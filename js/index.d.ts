export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

export interface ClientOptions {
  baseUrl: string;
  username: string;
  password: string;
  verifySsl?: boolean;
  timeout?: number;
  defaultHeaders?: Record<string, string>;
  queryDefaults?: Record<string, string>;
  releaseVersion?: string;
  systemId?: string;
}

export interface RequestOptions {
  params?: Record<string, string>;
  json?: JsonValue;
  data?: JsonValue;
  expectJson?: boolean;
  systemScope?: boolean;
}

export declare class Client {
  call<TResult = unknown>(
    methodPath: string,
    args?: JsonValue[],
    kwargs?: { [key: string]: JsonValue | undefined },
  ): Promise<TResult>;

  invoke<TResult = unknown>(
    methodPath: string,
    args?: JsonValue[],
    kwargs?: { [key: string]: JsonValue | undefined },
  ): Promise<TResult>;

  request<TResult = unknown>(
    method: string,
    endpoint: string,
    options?: RequestOptions,
  ): Promise<TResult>;

  runPython<TResult = unknown>(source: string): Promise<TResult>;

  close(): Promise<void>;
}

export declare function createClient(options: ClientOptions): Promise<Client>;
