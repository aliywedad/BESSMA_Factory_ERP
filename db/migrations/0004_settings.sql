-- Settings: every list the app offers in a dropdown can be maintained by an admin.
ALTER TABLE unit ADD COLUMN archived_at timestamptz;
