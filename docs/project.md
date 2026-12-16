# Project

The one file you fill in. Replace each bracketed placeholder, delete the example lines, and commit. Agents read this file first.

## 1. What we are building

[One paragraph: what the product does, and the one job the first version must do.]

Example: A web app where a small clinic books, moves and cancels appointments.

## 2. Who it is for

[Who uses it, and what they already use today.]

Example: Front-desk staff at clinics with 1 to 5 rooms, who now use a paper diary.

## 3. The goal line

[One measurable outcome and a date. The lead tests each scope addition against it.]

Example: 3 clinics book every appointment in the app for 4 weeks in a row, by the end of June 2027.

## 4. Constraints

- Deadline: [date, or "none"]
- Budget: [monthly hosting and service budget]
- Systems it must work with: [existing systems, or "none"]

Example: Budget: under 50 USD a month for hosting and services.

## 5. Tier 1 decisions reserved for the owner

Agents ask the owner before any of these. They decide everything else and log it.

1. Scope: what is in and out of the product.
2. User-visible behaviour.
3. Cost: anything that changes a recurring bill.
4. Hosting and the location of data.
5. Licences of shipped code.
6. Security posture: sign-in method, data retention, who can see what.
7. Anything hard to undo: a data migration, a public release, a deletion.

Example: 8. Any change to how the app sends email to patients.

## 6. Licence policy for dependencies

1. Allowed in shipped code: MIT, BSD, Apache-2.0, ISC, MPL-2.0.
2. Copyleft licences (GPL, AGPL, LGPL) only by owner decision.
3. Build and development tools that ship no code: any licence that is not copyleft. Log each one.

Example: 4. The PostgreSQL License is also allowed.

## 7. Coverage floor

The check fails when a package falls below the floor. Agents never lower it.

- Lines: 85%
- Branches: 75%
- Measured: per package

Example: Lines: 90% for the billing package.

## 8. Owner working preferences

[How you want reports, and what agents should never ask you.]

Example: Start each report with what changed for users, then the evidence.
Example: Never ask me to choose a library, a folder layout or a test tool.

## 9. Owner

[Your name or handle. The rules call this person "the owner".]
