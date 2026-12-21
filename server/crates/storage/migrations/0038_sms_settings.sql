-- SMS gateway of this installation (issue #93, ADR-0056). One row, always present, so `version`
-- keeps counting across a delete and a re-creation. `url IS NULL` means "not set up". `headers`,
-- `body` and `success_values` are JSON text and hold placeholders, not secrets; `secrets_sealed`
-- is a JSON map of secret name to sealed value (api/src/sealed.rs). `tested_at` is the last
-- successful test send of the settings as they are now; any change clears it.
CREATE TABLE IF NOT EXISTS sms_settings (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    url             TEXT,
    headers         TEXT,
    body_format     TEXT CHECK (body_format IS NULL OR body_format IN ('JSON', 'FORM')),
    body            TEXT,
    secrets_sealed  TEXT,
    success_pointer TEXT,
    success_values  TEXT,
    country_code    TEXT,
    number_format   TEXT CHECK (number_format IS NULL OR number_format IN
                        ('NATIONAL', 'INTERNATIONAL', 'INTERNATIONAL_NO_PLUS')),
    ca_pem          TEXT,
    version         INTEGER NOT NULL,
    tested_at       TEXT,
    updated_by      TEXT,
    updated_at      TEXT
);

INSERT OR IGNORE INTO sms_settings (id, version) VALUES (1, 0);
