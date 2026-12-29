export const DEFAULT_DATASET_PATH = "tests/depletion/depletion-samples.json";
export const DEFAULT_OUTPUT_JSON_PATH = "tests/depletion/last-run.json";

export const PREFILTER_TAU_GRID: readonly number[] = [
  0.3,
  0.35,
  0.4,
  0.45,
  0.5,
  0.55,
  0.6,
  0.65,
  0.7,
];

export interface RankBucketDef {
  label: string;
  minRank: number;
  maxRank: number | null;
}

export const RANK_BUCKETS: readonly RankBucketDef[] = [
  { label: "1..10", minRank: 1, maxRank: 10 },
  { label: "11..19", minRank: 11, maxRank: 19 },
  { label: "20..25", minRank: 20, maxRank: 25 },
  { label: "26+", minRank: 26, maxRank: null },
];
