export type TokenTabOptions = {
  project?: string;
  feature?: string;
  provider?: string;
  model?: string;
  endpoint?: string;
  timeoutMs?: number;
  strict?: boolean;
  onError?: (error: unknown) => void;
};

export type TaskMetadata = TokenTabOptions & {
  id?: string;
  task?: string;
  attempts?: number;
  testsPassed?: boolean;
  quality?: number | ((result: unknown) => number | Promise<number>);
  success?: boolean | ((result: unknown) => boolean | Promise<boolean>);
};

export declare function instrument<T extends object>(client: T, options?: TokenTabOptions): T;
export declare const wrap: typeof instrument;
export declare function withTask<T>(metadata: TaskMetadata, operation: () => T | Promise<T>): Promise<T>;
export declare function normalizeResponse(response: unknown, request?: unknown, options?: TokenTabOptions): Record<string, unknown> | null;
export declare function flush(): Promise<void>;
