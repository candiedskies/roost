# Module audit · Roost

Roost uses its own Node HTTP server, SQLite migrations and browser modules. The upstream planner is a reference, not a runtime dependency. This inventory records what actually ships rather than assuming every upstream module survived the fork.

| Upstream area | Decision | Roost equivalent or rationale |
| --- | --- | --- |
| Family | Replace | One household per database. An owner and residents or two equal partners, joined by invitation. |
| Tasks | Replace | Weighted chores, round-robin assignment, swaps and completion shares over 30 and 90 days. |
| Budget | Narrow | Recurring household bills, monthly charges, repayment suggestions and permanent settlement history. No personal accounts, loans or payment processing. |
| Calendar | Keep core | Shared events, including scheduled date ideas. External synchronization deferred. |
| Notes & Contacts | Narrow | Notes and house details; no contact directory or CardDAV. |
| Shopping | Keep core | Shared groceries and supplies, with one-step restocking. |
| Birthdays | Replace | Important dates with yearly countdowns in the relationship space. |
| Backup | Replace | Local SQLite snapshots and a documented restore procedure. JSON exports are separate. |
| Reminders | Defer | Dashboard dates and bills only; no push infrastructure. |
| Documents | Defer | File storage and permissions need a separate design. |
| Meals, Recipes, Pantry | Defer | Shopping and supplies cover essentials without a kitchen suite. |
| Waste collection | Narrow | A shared bin-day note instead of municipal feeds. |
| API tokens | Defer | The web app uses sessions, not a third-party token manager. |
| Schedule | Cut | No shift or timetable planner. |
| Health | Cut | Clinical records are outside household coordination. |
| Rewards | Cut | Chore weights measure effort, not prizes. |
| Housekeeping | Cut | No staff management. |
| Inventory | Cut | Supplies track consumables rather than assets. |

## New in Roost

Mode defaults are in [mode.js](../roost/mode.js). Both modes have bills, chores, a calendar, notes, shopping, supplies and house information. Couple mode adds dates, a journal, photo memories, ideas and goals. Weekly replies are opt-in. There is no general-purpose module marketplace or family mode.

The original module references are in the [upstream guide](UPSTREAM.md). For deployment, use [Roost's own instructions](SELF-HOST.md).
