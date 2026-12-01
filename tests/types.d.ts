declare module '../../scripts/migration/migrate-legacy-mongo.mjs' {
  export function transformLegacyExport(legacyJson: {
    users?: Array<Record<string, unknown>>;
    students?: Array<Record<string, unknown>>;
    events?: Array<Record<string, unknown>>;
    od_records?: Array<Record<string, unknown>>;
    od_passes?: Array<Record<string, unknown>>;
  }): {
    report: {
      totals: Record<string, number>;
      migrated: Record<string, number>;
      skipped: Array<unknown>;
      invalid: Array<unknown>;
      idMapping: Record<string, Record<string, string>>;
    };
    transformedUsers: Array<Record<string, unknown>>;
    transformedRecords: Array<Record<string, unknown>>;
    transformedPasses: Array<Record<string, unknown>>;
  };
}
