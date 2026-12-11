# FBP Hub design rules

Read this before any change to how a page looks. FBP is a twelve-friend dynasty
league's home field, not a SaaS dashboard. Every screen should look like it
belongs to baseball and to this league.

## The look (Hub 3.1, 2027 season)

- **Palette:** Pennant light and dark, as voted by the league. Colours come
  only from the semantic tokens in `js/main.js` (`--page --surface --ink
  --muted --rule --hover --band --on-band --fill-accent --on-fill-accent
  --text-accent --text-accent2 --kicker`, status text `--ok-text --bad-text
  --warn-text`). No raw hex in page CSS.
- **Type:** Alfa Slab One for page and section titles, Graduate for the few
  labels listed below, Bitter for everything else, including numbers.
  Throwback themes swap these through `--font-title --font-label --font-body`.
- **Shape:** square corners (2px at most), no drop shadows, thin rules
  (`--rule`) between rows, a 3px ink rule under a section heading.

## The signature: the scoreboard

The hand-operated outfield board. Numbers a manager checks first hang as
plates in a dark green panel. Use `slotHTML(value)` for one plate and
`scoreboardHTML(cols)` for a board (`js/main.js`); records split with
`recordPlates('165-234-21')`. Board colours (`--board --plate --chalk
--lamp`) stay the same in every theme.

Use it for: team records (week and season), matchup and game scores, standing,
WizBucks balances and amounts at stake (high bid, cost of a trade), draft and
auction clocks, counts that need attention ("Needs you 1").

Do not use it for: ordinary table cells, decoration, anything that is not a
number. One board per screen region; it is the bold idea, so everything around
it stays quiet.

## Capitals

Tracked capitals (Graduate, uppercase, letter-spaced) are allowed only for:
table column headers, team abbreviations and team tags, position and contract
codes (2B, TC 1), the bottom tab bar, and the scoreboard's painted labels.
Everything else (section names, field labels, hints, buttons in body copy,
"Show", "Tap a row…") is sentence case in Bitter or a real heading.

## Never

- Icons beside headings, in menu items, or in a tinted square on a list row or
  card. Icons only where they label an action that has no room for a word,
  or in a tab bar (the phone bottom bar, the admin tabs) with a short label
  under each one.
- An arrow on every list row; the row is the link.
- A row of "small label, big number" fact tiles. Put those numbers on the
  scoreboard or in a sentence.
- Cards inside cards, boxes inside panels, uniform grids of identical cards
  where a ruled list or table fits.
- Coloured left-edge stripes, gradients, glows, glassmorphism, rounded
  shadowed cards.
- Emoji in headings, buttons or messages.
- Pill badges for counts (use a small plate: `slotHTML(n, 'slot-sm')`).
- Decorative numbering on things that are not a sequence.
- MLB or club logos, wordmarks or club colour pairs.

## Numbers and tables

- `font-variant-numeric: tabular-nums` on every stat, score and amount.
- Numbers right-aligned in tables; rates as .287 / 3.41.
- Stat lines read like the back of a baseball card (`.card-line`), not a
  label/value list.
- Wide tables on phones use `js/table-expand.js` (key columns, a "Show"
  picker, tap a row for the rest), never a sideways-scrolling page.

## Copy

Name things by what managers do ("Place bid", "Offer trade"), use the same
verb in the button and the confirmation ("Bid placed"). Errors say what
happened and what to do. Empty states name the next action. The league voice
is a mock-serious front office.

## Done means

Screenshots with the real fonts at 393 and 1440 wide, light and dark, plus one
throwback; no sideways scroll; text contrast 4.5:1 (3:1 for large text);
tap targets 40px or more on phones; and the question "could this screen
belong to any other app?" answered no.
