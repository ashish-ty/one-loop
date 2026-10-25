# One Owner answers for a Run

Every Inbox item of a Run goes to its Owner, the Member who raised it, and only the Owner can answer it. That includes Proof approvals, Gated action approvals (an Environment deploy's yes among them), questions, budgets and Stop rule decisions. v1 has no approver Roles, four-eyes checks, followers or escalation. Admins can cancel a Run but can't answer for it. We chose this so that whoever runs a Loop is responsible for it end to end. The cost is that no one can approve a deploy on someone else's Run.

## Considered Options

- **Owner plus an approver Role named on each gate, with optional four-eyes:** rejected. It splits responsibility, and it forces items that several people can partly answer.
- **Owner only, with admins able to answer on their behalf:** rejected. Cover for an absent Owner is cancelling and raising the Run again, not answering for them.

## Consequences

- Roles decide who may raise which Loops and use which Environments, never who may answer an item.
- A Run waits on at most one Inbox item at a time, because each pause makes one item and only one person answers it.
- If an Owner is away, their Runs wait until the 7-day expiry or until an admin cancels them. There is no re-notify or escalation in v1.
