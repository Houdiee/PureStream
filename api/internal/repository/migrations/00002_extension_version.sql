-- +goose Up
-- The version of the extension that saved the row ("1.0.3"), so a release's reports can be found and corrected
-- if it read a site wrong. Rows saved before this have none.
ALTER TABLE reports ADD COLUMN extension_version TEXT;
