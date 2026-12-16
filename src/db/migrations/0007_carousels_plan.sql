-- Which daily plan a carousel was written for. At most one carousel per plan (one per day),
-- so the daily job can skip the carousel when it already ran today.
ALTER TABLE carousels ADD COLUMN plan_id TEXT REFERENCES plans(id);
CREATE UNIQUE INDEX uq_carousels_plan ON carousels(plan_id) WHERE plan_id IS NOT NULL;
