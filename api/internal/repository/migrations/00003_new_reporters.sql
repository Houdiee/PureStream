-- +goose Up
-- How many reporter IDs each network brought in today (report.MaxNewReportersPerNetwork): the network as a keyed hash
-- (handler.FromOrigin), never an address, and never linked to an ID or a report. Only today's rows are kept.
CREATE TABLE new_reporters (
    day DATE NOT NULL,
    network TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (day, network)
);
