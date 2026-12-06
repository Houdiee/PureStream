-- +goose Up
-- One row per report; a reporter's rows for a listing are their own reports. The listing is what the site
-- showed (titles normalized); listing.Applies decides which rows match it. start/end are start_time/end_time:
-- `end` is a reserved word. IF NOT EXISTS: a database made before migrations adopts this as it is.
CREATE TABLE IF NOT EXISTS reports (
	id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,  -- ids are never reused, so INTEGER could run out
	kind            TEXT NOT NULL CHECK (kind IN ('movie', 'show')),
	reporter_hash   TEXT NOT NULL,             -- sha256 of the anonymous reporter ID
	severity        INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 3),
	start_time      NUMERIC(9, 2) NOT NULL,    -- seconds, to the hundredth
	end_time        NUMERIC(9, 2) NOT NULL,
	upvote          BOOLEAN NOT NULL,          -- false: a downvote ("nothing there")
	platform        TEXT NOT NULL,             -- where it was made: across sites, shows need episode titles
	title           TEXT NOT NULL,             -- the show or movie title as the site showed it (normalized)
	season          INTEGER,                   -- as the site showed it; NULL for a movie
	episode         INTEGER,
	episode_title   TEXT NOT NULL,             -- '' when unknown or generic ("Episode 3")
	created_at      TIMESTAMPTZ NOT NULL DEFAULT now()  -- when the vote was first saved: the listings a reporter added to in a day
);

CREATE INDEX IF NOT EXISTS reports_listing_idx ON reports (kind, title, season, episode);
CREATE INDEX IF NOT EXISTS reports_reporter_idx ON reports (reporter_hash);
