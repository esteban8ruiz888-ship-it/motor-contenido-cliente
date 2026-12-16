-- Which slot of a daily plan a script was written for (scripts.plan_id already exists).
-- Lets the daily job skip slots that already have a script for today's plan.
ALTER TABLE scripts ADD COLUMN plan_slot INTEGER;
CREATE UNIQUE INDEX uq_scripts_plan_slot ON scripts(plan_id, plan_slot)
  WHERE plan_id IS NOT NULL AND plan_slot IS NOT NULL;
