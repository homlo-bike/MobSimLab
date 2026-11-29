-- 0030: IOM Displacement Tracking Matrix data (bundled plugin org.mobsimlab.iom-dtm). The DTM API needs a
-- subscription key. An Admin saves it here, encrypted like the Esri key (0024); the API calls IOM with it, so
-- browsers never see it. The key is never returned by the API, written to the audit log or logged.

ALTER TABLE iam.instance
  ADD COLUMN iom_dtm_api_key text CHECK (iom_dtm_api_key IS NULL OR length(iom_dtm_api_key) BETWEEN 20 AND 4000),
  ADD COLUMN iom_dtm_key_saved_at timestamptz,
  ADD COLUMN iom_dtm_key_saved_by uuid REFERENCES iam."user" (id) ON DELETE SET NULL;
