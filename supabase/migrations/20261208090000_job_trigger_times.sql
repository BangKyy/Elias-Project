-- One morning slot for the source jobs (docs/MVP.md, Job triggers). Decided by
-- the product owner on 3 Dec 2026: football, Hacker News, OpenAlex and both Open
-- Library jobs start together at 04:30 WIB (21:30 UTC), before the first visit
-- of the day generates the cycle; each runs on its own GitHub runner, and the
-- two Open Library jobs queue in their shared concurrency group. Football's
-- morning snapshot now holds the overnight European results; Hacker News
-- drops from every 6 hours to once a day, which is all the cycle reads (it
-- ignores a snapshot older than a day). Steam stays at 20:00 WIB, the evening
-- peak: player counts at 04:30 WIB would be the night-time low. Open Food Facts
-- (monthly) and the Pinterest token (weekly) are unchanged.
--
-- cron.schedule with an existing job name replaces that job's schedule.

select cron.schedule('trigger-football-refresh', '30 21 * * *', $$select job_trigger.dispatch('football-refresh.yml')$$);
select cron.schedule('trigger-hn-snapshot', '30 21 * * *', $$select job_trigger.dispatch('hn-snapshot.yml')$$);
select cron.schedule('trigger-openalex-refresh', '30 21 * * *', $$select job_trigger.dispatch('openalex-refresh.yml')$$);
select cron.schedule('trigger-openlibrary-availability', '30 21 * * *', $$select job_trigger.dispatch('openlibrary-availability.yml')$$);
select cron.schedule('trigger-openlibrary-trend', '30 21 * * *', $$select job_trigger.dispatch('openlibrary-trend.yml')$$);
