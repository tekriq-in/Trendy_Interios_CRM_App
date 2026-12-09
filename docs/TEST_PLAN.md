# Test plan: the whole flow, web and mobile

A walk through the real business flow, role by role. Each step says what to do and what you should see. Use a **local or staging** environment, never production (the steps create data).

The business rules being checked are the ones in `CLAUDE.md`:
**R1** client isolation, **R2** approval gate, **R3** handover needs proof, **R4** SLA escalation is manual, **R5** MFA for approvers (see section 8: not enforced yet), **R6** no system-only permissions on roles.

---

## 0. Setup

| Item | Value |
|---|---|
| Web | http://localhost:3000 |
| API | http://localhost:3001 (`/health/ready` should say `db: connected`) |
| Mobile | Expo Go on a phone on the **same Wi-Fi**, `exp://<PC LAN IP>:<metro port>`. Start the app with `EXPO_PUBLIC_API_URL=http://<PC LAN IP>:3001/api/v1` |

Accounts (the seed creates the demo ones outside production only):

| Role | Login | Notes |
|---|---|---|
| MD / Admin | `admin@trendyinterios.in` | password = your local `SEED_MD_PASSWORD` |
| GM | `gm@trendyinterios.in` | `Demo@gm123!` |
| Dept Head | `head@trendyinterios.in` | `Demo@head123!` |
| Employee | `emp@trendyinterios.in` | `Demo@emp123!` |

Data to prepare (web, as Admin): two clients, and two projects. **Project A**: assign the Employee, Dept Head and GM. **Project B**: assign only Dept Head and GM, **not** the Employee. Or run `node apps/api/scripts/qa/seed-demo-data.js` (needs `QA_ADMIN_PASSWORD`).

Stages, in order: Enquiry, Measurement, Design, Purchase, Manufacturing, Assembly, Delivery, Final Clean & Handover.

---

## 1. Sign-in and accounts (web + mobile)

| # | Do | Expect |
|---|---|---|
| 1.1 | Log in as each of the four roles on web | Each lands on the dashboard; menu items differ by role |
| 1.2 | Wrong password 3 times | Error each time, no crash. After ~10 tries in a minute you get "too many requests" (rate limit), not a lockout page |
| 1.3 | Log in on mobile as the Employee | Home screen opens. Quit and reopen the app | Still signed in (or asks again, no error) |
| 1.4 | Admin: Users, create a user, then deactivate them | The deactivated user cannot log in |
| 1.5 | Change password flow (`/change-password`) | Old password stops working, new one works |

## 2. Client isolation (R1): do this first, it is the most important rule

Log in as the **Employee** on web and mobile.

| # | Do | Expect |
|---|---|---|
| 2.1 | Open the Projects list | **Only Project A.** Project B never appears (list, search, dashboard, chat, handovers, blockers, approvals, purchase items) |
| 2.2 | In the browser, type the URL of Project B's page | "Not found", not B's data |
| 2.3 | Open Chat | You see Project A's group and department channels, **no group for Project B** |
| 2.4 | Dashboard / board | Counts and cards include A only |
| 2.5 | Log in as Dept Head and Admin | Both A and B are visible |

## 3. Tasks (Employee on A, then Dept Head)

| # | Do | Expect |
|---|---|---|
| 3.1 | Employee: create a task on A (title, department, assignee) | Appears in the task list on web and mobile |
| 3.2 | Move it To do, In progress, Done | Status updates on both apps; Admin sees it |
| 3.3 | Rename the task (pencil icon) | Title updates; an empty title is rejected |
| 3.4 | Employee tries to delete a task | Not allowed. Dept Head can |

## 4. Blockers and SLA (R4: escalation is manual)

| # | Do | Expect |
|---|---|---|
| 4.1 | Employee: raise a blocker on A (title 5+ characters) | Appears on the Blockers page for GM/Admin |
| 4.2 | Employee tries to resolve it or trigger SLA | Not allowed |
| 4.3 | GM resolves it | Status becomes resolved |
| 4.4 | Admin triggers SLA escalation on a blocker | Works. **Nothing escalates by itself**, however long it sits |
| 4.5 | SLA page | The report loads. Setting hours to 0 or a negative number is refused; 72 is accepted |
| 4.6 | **Offline (mobile):** airplane mode, raise a blocker, turn the network back on | It syncs **once**. Check on web that there is exactly one copy |

## 5. Stage handover (R3: proof required)

The pipeline moves Enquiry to Measurement and so on through a handover.

| # | Do | Expect |
|---|---|---|
| 5.1 | Employee: raise a handover from the current stage to the next **without a photo** | Refused ("proof required") |
| 5.2 | Add a proof photo (mobile: camera or gallery) and raise it again | Created as **draft** |
| 5.3 | Employee tries to confirm or accept their own handover | Not allowed |
| 5.4 | Dept Head confirms, then accepts | Status confirmed, then accepted |
| 5.5 | Check the project's current stage | **See known gap G1 below.** Record what you observe |
| 5.6 | **Offline (mobile):** raise a handover offline with a photo, reconnect | Photo shows as "pending", then uploads; one handover is created |

## 6. Client messages and the approval gate (R2)

| # | Do | Expect |
|---|---|---|
| 6.1 | Employee: draft a client update (AI is mocked locally; English and Tamil) | A draft message appears for editing |
| 6.2 | Employee: submit it for approval on A | Status **pending**. Nothing is sent to anyone |
| 6.3 | Employee: try the same on Project B | Not allowed (not found) |
| 6.4 | Employee opens the Approvals page / endpoint | Cannot decide; cannot see the queue |
| 6.5 | GM or Admin: open the approvals queue, edit the text, approve | Status approved. Locally WhatsApp is a **mock**, so the log shows a send, no real message |
| 6.6 | Reject one with a reason | Status rejected; reason visible to the requester |
| 6.7 | Employee: try to read client replies (the inbox) | Not allowed. Admin, GM and Dept Head can |

## 7. Purchase items, shade card, documents, chat

| # | Do | Expect |
|---|---|---|
| 7.1 | Add a purchase item (item, qty, area, brand, code, size, finish) | Row appears with S.No |
| 7.2 | Add the **same six fields** again | Quantity is **added** to the existing row, not a new row |
| 7.3 | Mark ordered, then receive part of it | Status shows partial; receiving more than ordered is refused |
| 7.4 | Export the purchase PDF | Downloads with an Ordered column |
| 7.5 | Shade card: add 2 entries, reorder, send for approval | Revision R1 stamped after sending; the PDF is generated. Add a third entry and send again: it is R2 and the new one is marked NEW |
| 7.6 | Try a project title containing `:` or `/` and send a shade card | Works (file names are sanitised) |
| 7.7 | Upload a document or photo to A | Visible to A's team; not to anyone outside A |
| 7.8 | Chat: message a colleague, then a project group | Delivered live to the other logged-in user |
| 7.9 | Start a direct message to a user that does not exist (API) | 404, no empty chat is created |

## 8. Admin areas

| # | Do | Expect |
|---|---|---|
| 8.1 | Roles: create a role, tick permissions, save | Saved. System-only permissions (`whatsapp:send_approved`) are not selectable/kept (R6) |
| 8.2 | Departments, Users, Org chart, Activity log | Load for Admin; **Employee gets blocked** on Users, Roles, Activity log |
| 8.3 | Activity log | Contains your actions from the sections above, newest first |
| 8.4 | Dashboard charts | Render with the data you created |

---

## Known gaps to look for (decisions needed, not test failures)

- **G1: stage moves and handovers are separate mechanisms.** The **Advance stage** action moves a project immediately (and creates a draft handover with no proof); a raise, confirm, accept handover enforces proof but does **not** move the stage. In the same way, an Employee can advance their own project several stages in one call. Decide which path is the source of truth. PR #16 tries to connect them on mobile.
- **G2: MFA (R5) is not enforced.** Approvers can approve and trigger SLA with a password alone, and neither app has an MFA enrolment screen. See `docs/SECURITY.md`.
- **G3: shade card send goes straight to the client.** Sending the shade card WhatsApps the PDF immediately and creates the approval record afterwards, which looks like it bypasses R2. Confirm whether that is intended.
- **G4: "Department Head" holds `approvals:decide`**, so they can approve client messages; older docs say MD and GM only.

---

## Automated checks (local API only)

These refuse to run against anything but `localhost` and need `QA_ADMIN_PASSWORD`. They create data in the target database.

```
cd apps/api/scripts/qa
QA_ADMIN_PASSWORD=... node e2e-flow.js          # the flow above, by role (~60 checks)
QA_ADMIN_PASSWORD=... node isolation-check.js   # Employee vs a project they are not on: expect 0 leaks
QA_ADMIN_PASSWORD=... node route-probe.js ../../src/modules   # every route: no 5xx on bad input
```

`e2e-flow.js` currently reports one failing check, the stage not moving after handover acceptance (G1).
