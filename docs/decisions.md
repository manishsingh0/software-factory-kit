# Decisions

The lead writes this file. The owner's decisions get IDs D1, D2 and so on.

Archive rule: when this file passes 3,000 words, the lead moves the oldest Closed entries out. It also moves every Status line but the 20 newest. Both go to docs/archive/decisions.md, word for word.

## Status

Newest first. One line per finished change or stop: the date, what happened, and a pointer.

## Open

Each open decision: its ID, the question, the options with one trade-off each, and a recommended default.

Format:

- D<n>: <question>. Options: (a) <option>: <trade-off>; (b) <option>: <trade-off>. Recommended: (a), because <reason>.

## Closed

One index line per decision: its ID, the date, the decision and the reason.

Format:

- D<n>, <date>: <decision>. Reason: <reason>.
