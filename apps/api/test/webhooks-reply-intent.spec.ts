import { Types } from 'mongoose';
import { classifyReply } from '../src/modules/webhooks/reply-intent';
import { WebhooksService } from '../src/modules/webhooks/webhooks.service';

describe('classifyReply', () => {
  it.each([
    'yes', 'OK', 'Okay.', 'ok sir', 'Yes, please proceed!', 'go ahead 👍', 'I approve this is ok',
    'approved, thank you', 'சரி', 'ஆம் தொடரலாம்', 'ஓகே சார்', 'seri sir',
  ])('confirms %p', (text) => expect(classifyReply(text)).toBe('confirm'));

  it.each([
    'no', 'not ok', 'Not okay.', "don't proceed", 'don’t proceed', 'do not proceed', 'not approved',
    'not yet', 'please wait', 'வேண்டாம்', 'சரி இல்லை', 'ஒப்புதல் இல்லை', 'vendam sir',
  ])('rejects %p', (text) => expect(classifyReply(text)).toBe('reject'));

  it.each([
    '', 'ok?', 'is this ok', 'ok no', 'no problem, proceed', "I can't confirm", 'not sure',
    'ok but change the laminate', 'I will confirm tomorrow', 'please confirm', 'ok 👎',
    'I don’t know', 'send me a note', 'okra', 'சரி ஆனால் நிறம் மாற்றவும்',
  ])('treats %p as ambiguous', (text) => expect(classifyReply(text)).toBe('ambiguous'));
});

describe('WebhooksService shade card replies', () => {
  const lean = (value: unknown) => ({
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
  });

  async function reply(text: string) {
    const approval = { _id: new Types.ObjectId(), project: new Types.ObjectId(), kind: 'shade_card_customer', status: 'pending' };
    const clients = { findOne: jest.fn(() => lean({ _id: new Types.ObjectId(), name: 'Client' })) };
    const projects = { find: jest.fn(() => lean([{ _id: approval.project }])), updateOne: jest.fn() };
    const approvals = { findOne: jest.fn(() => lean(approval)), findByIdAndUpdate: jest.fn() };
    const messages = { create: jest.fn() };
    const service = new WebhooksService(
      clients as never, projects as never, approvals as never, messages as never, { emit: jest.fn() } as never,
    );

    await service.handleInbound({
      entry: [{ changes: [{ value: { messages: [
        { from: '919876543210', id: 'm', timestamp: '1700000000', type: 'text', text: { body: text } },
      ] } }] }],
    });
    return { approvals, messages };
  }

  it('approves on a clear yes', async () => {
    const { approvals } = await reply('ok');
    expect(approvals.findByIdAndUpdate).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ status: 'approved' }),
    );
  });

  it.each(['not ok', "don't proceed"])('rejects, never approves, on %p', async (text) => {
    const { approvals } = await reply(text);
    expect(approvals.findByIdAndUpdate).toHaveBeenCalledTimes(1);
    expect(approvals.findByIdAndUpdate).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ status: 'rejected' }),
    );
  });

  it('leaves the card pending and files an ambiguous reply in the inbox', async () => {
    const { approvals, messages } = await reply('ok but change the colour');
    expect(approvals.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(messages.create).toHaveBeenCalledTimes(1);
  });
});
