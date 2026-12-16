CREATE TABLE IF NOT EXISTS hs_legacy_record_map (
  collection text NOT NULL,
  legacy_id text NOT NULL,
  record_id uuid NOT NULL,
  imported_by uuid REFERENCES hs_users(id),
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, legacy_id),
  UNIQUE (collection, record_id),
  FOREIGN KEY (collection, record_id) REFERENCES hs_records(collection, record_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hs_legacy_record_map_record_idx ON hs_legacy_record_map(record_id);
