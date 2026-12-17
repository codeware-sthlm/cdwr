export type DocOutcomeAction =
  'created' | 'updated' | 'unchanged' | 'deleted' | 'conflict';

export type DocOutcome = {
  path: string;
  title: string;
  action: DocOutcomeAction;
  file?: string;
  changes?: string[];
};

export type MediaOutcome = {
  filename: string;
  action: 'uploaded' | 'existed' | 'would-upload';
};

export type DocsSyncWarning = { file: string; message: string };

export type DocsSyncReport = {
  dryRun: boolean;
  tenant: string;
  commit: string;
  outcomes: DocOutcome[];
  media: MediaOutcome[];
  warnings: DocsSyncWarning[];
};
