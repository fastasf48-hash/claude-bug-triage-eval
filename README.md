# Claude bug triage evaluation

A 20-case evaluation set that measures how well a Claude model triages software reports. For each report the model picks a category (bug, feature request or question) and a severity.

## Run it

You need Node 22 or later and Claude API access.

```
npm ci
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm run eval
```

This makes 20 billed API calls. The default model is `claude-opus-5-6`, which requires 30-day data retention. Set the `MODEL` environment variable to test another one.

`npm test` checks the cases, the scoring and the runner against a fake local API. It needs no key and costs nothing. GitHub Actions runs it on every push and pull request.

## Scoring

- A case passes only when category and severity both match exactly. No model judges the answers.
- The run fails below a 90% pass rate, or if any case could not be graded.
- Refusals, cut-off replies and API errors are listed as not graded, so they never count as wrong answers.
- Full output goes to `results.json`.

## The cases

The reports are synthetic, and their expected answers follow the rules in the prompt in `triage.js`. Some are built to mislead: a calm report of a password leak, a furious one about a logo colour, a feature request labelled "Bug", and a report that tells the model to ignore its instructions.

With 20 cases, one answer moves the score by 5 points, so treat small differences between models as noise.
