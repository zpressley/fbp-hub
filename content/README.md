# content/

Hand-edited league content. Unlike `data/` (synced from the bot), nothing
here is overwritten automatically, so edit these files directly.

## league-office.json

The League Office feed (`league-office.html`, and the newest item on the
home page). Newest first is not required; items are sorted by `date`.

```json
{
  "id": "2026-12-hub-3-1",          // unique, used for the #link
  "date": "2026-12-09",
  "type": "statement",              // statement | ruling | embargo
  "title": "Headline",
  "from": "The League Office",
  "body": ["One paragraph per string."],
  "embargo_until": "2027-01-05"     // optional: body stays hidden until this day
}
```

## history.json

The History page (`history.html`). `seasons` holds one entry per year:
`champion`, `runner_up`, `note` and `links` are all optional. `records`
is the record book: `{ "record": "...", "holder": "...", "value": "...", "season": 2019 }`.

The look of each season (colours and fonts) comes from `brand/themes.json`.

## team-logos.json

League-wide team logos: `{ "WAR": "content/logos/WAR.png" }`. Until the bot
accepts logo uploads (`POST /api/settings/team-logo` with `{ "image": "<data URL>" }`),
a logo uploaded on the settings page is kept on that manager's device only;
add the file here to show it to everyone. A team with no logo gets a circle
in its main colour.
