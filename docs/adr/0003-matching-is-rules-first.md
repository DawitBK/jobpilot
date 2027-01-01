# ADR-0003: Matching is rules first, reproducible, and hard filters always win

**Status:** accepted; the parts and weights were revised as `rules-2` on 2027-01-01

A candidate needs to know why a job scored what it did. The score is a pure function
(`matching/score.ts`, with the reading of a posting's words in `matching/read-job.ts`) of the candidate's facts
and the job's facts, so it is reproducible, testable and explainable:

| Part      | Weight | How it is worked out                                                                                                                                |
| --------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| skills    | 35%    | share of required (75%) and preferred (25%) skills held, with aliases; and how many of the person's own skills the posting names, whatever they are |
| role      | 30%    | how near the job's title is to the roles they are after (their target roles, else their own titles): the same work, work nearby, or something else  |
| location  | 15%    | remote preference against the job's arrangement, capped when the place is wrong or a remote job is limited to places they are not in                |
| seniority | 12%    | distance between the level their years suggest and the job's level, and the years the posting asks for                                              |
| salary    | 8%     | how far the job's range reaches into what they need; neutral when either side is silent or the currency is not US dollars                           |

When a profile names no roles at all, the role part is left out and the others weigh 45, 20, 20 and 15.

`APPLY` from 80, `MAYBE` from 60, `SKIP` below. **Hard filters decide first**: needing sponsorship
for a job that offers none, an on-site job outside the candidate's locations when they will not
relocate, an on-site job for someone who wants remote only. A filtered job is a SKIP with the filter
named, whatever its other scores; nothing downstream, including an AI layer, may override it.

Every score carries its reasons, sentences built only from the profile and the posting. Nothing is inferred that
is not written in one of the two.

**Age** is not part of the score, or the same job would score differently each day. The list of matches is ordered
by score less a point for every three days since the posting, ten at most. Jobs a source no longer lists close once
they are 45 days old.

A match that is not a SKIP opens an application once. A job is the same job whatever feed it arrives
by: its identity is a hash of the normalised company, title and place, unique per tenant, so
re-polling a source never duplicates.

## Why rules-2

`rules-1` had no idea of what kind of work a job is. A remote sales job that names no technology scored 67 for an
engineer: skills neutral, location full. It opened an application. Measured on the 34 hand-judged postings in
`matching/ranking.test.ts` (run with `SHOW_RANKING=1` to see them):

|                                               | rules-1 | rules-2 |
| --------------------------------------------- | ------- | ------- |
| engineer: order of the first ten (nDCG, of 1) | 0.77    | 0.95    |
| engineer: other people's jobs opened          | 15      | 0       |
| accountant: order of the first ten            | 0.81    | 1.00    |
| accountant: other people's jobs opened        | 8       | 0       |

The postings were written for the test and judged by one person, so this shows the fault is gone, not how good the
ranking is on a real market.

**Not used, on purpose:** embeddings and language models. They need a key or a new package, cost money per posting
and cannot say why. The rules fixed the measured fault without them. If real use shows jobs missed because they say
the same thing in other words, an embedding can come in as a bounded adjustment on top of this score, never a
replacement. The scoring version is stored on every match so old scores stay interpretable.
