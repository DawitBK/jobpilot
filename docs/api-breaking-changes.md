# Breaking API changes

The contract of the API is [openapi.json](openapi.json), generated from the schemas that validate every request
(`pnpm api:contract`). CI compares it with the contract of the branch a pull request goes into, and fails when a client
written against the old one would break: a field or value that is no longer accepted, a new required field, a tighter
limit, an answer that lost a field or may now be null.

When a break is deliberate, copy the line CI printed into the list below, in the same pull request, with the reason and
what clients should do. A new value in an answer's list of values is printed as a notice and does not fail.

## Accepted

None yet.
