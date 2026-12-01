# Customise it for any niche

Everything about who you target and how you write lives in `config/`. Change the files; no code changes are needed.

## Change who you target: `config/icp.yaml`
- `people.titles` / `seniorities`: who you want to talk to (e.g. "practice owner", "head of marketing").
- `companies.keywords`: Apollo organisation keyword tags for your niche (e.g. "dental clinic", "saas", "ecommerce").
- `companies.locations`, `employee_ranges`, `min_employees`.
- `signals`: the buying signals that matter to **your** offer, each with a `weight` and `max_age_days`. Examples:
  - **Selling SEO:** a new website or rebrand (`launch`), a new marketing lead (`leadership`)
  - **Selling recruiting:** lots of open roles (`hiring`)
  - **Selling to e-commerce:** a new market or new product line (`expansion`, `launch`), funding
- `disqualify_if`: who you never want, so the run never pads with weak fits.

## Change what you sell: `config/offer.md`
Write your one line, the problem in your buyer's words, the one idea every message shifts, and the easy first ask.

## Change your proof: `config/proof.md`
Add your real cases: who, before, what you built, after (with numbers), and a one-line story. Mark any client that
can't be named. **Only these numbers ever appear in messages.**

## Change how it sounds: `config/voice.md` and `config/banned-phrases.txt`
Add your vocabulary, your rules and your personal lines. Add every phrase you never want to see to the banned list.

## Change the sequence: `config/sequence.md`
Change the touches, timings and lengths here. If you change the email timings (default: follow-up +4 days, last
email +6), also change the numbers in `email_send_plan()` in `supabase/migrations/0003_sending.sql` and re-run that
migration.

## Change the snapshot
The evening routine builds a 5-item snapshot for interested prospects. For agencies that's "5 brands I'd go after
first". For other niches, describe the snapshot you want in `playbooks/evening-routine.md` Step 3, for example
"5 keywords you're missing", "5 quick wins on your site", or "5 companies in your area hiring".
