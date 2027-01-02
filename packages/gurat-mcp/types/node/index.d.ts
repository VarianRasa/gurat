// Minimal offline Node.js ambient type declarations for @gurat/mcp-cli.
// Allows strict TypeScript checking with "types": ["node"] without adding npm dependencies.

declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
  }

  interface ErrnoException extends Error {
    code?: string;
    errno?: number;
    path?: string;
    syscall?: string;
  }

  interface ReadableStream {
    on(event: string, listener: (...args: any[]) => void): this;
    once(event: string, listener: (...args: any[]) => void): this;
    off?(event: string, listener: (...args: any[]) => void): this;
    removeListener?(event: string, listener: (...args: any[]) => void): this;
    resume?(): this;
    pause?(): this;
  }

  interface WritableStream {
    write(chunk: string | Uint8Array, cb?: (err?: Error | null) => void): boolean;
    end?(chunk?: string | Uint8Array, cb?: () => void): this;
    on?(event: string, listener: (...args: any[]) => void): this;
  }

  type Platform =
    | 'aix'
    | 'android'
    | 'darwin'
    | 'freebsd'
    | 'haiku'
    | 'linux'
    | 'openbsd'
    | 'sunos'
    | 'win32'
    | 'cygwin'
    | 'netbsd';

  interface Process {
    readonly platform: Platform;
    readonly version: string;
    readonly execPath: string;
    readonly env: ProcessEnv;
    readonly pid: number;
    readonly argv: string[];
    readonly stdin: ReadableStream;
    readonly stdout: WritableStream;
    readonly stderr: WritableStream;
    cwd(): string;
    exit(code?: number): never;
  }
}

interface ImportMeta {
  readonly url: string;
}

declare const process: NodeJS.Process;

declare interface Buffer extends Uint8Array {
  toString(encoding?: string): string;
}

declare const Buffer: {
  from(input: string, encoding?: string): Buffer;
  from(input: ArrayBufferView | ArrayLike<number>): Buffer;
  byteLength(input: string, encoding?: string): number;
};

declare module 'node:http' {
  export interface IncomingMessage extends NodeJS.ReadableStream {
    readonly url?: string;
    readonly method?: string;
    readonly headers: Record<string, string | string[] | undefined>;
  }

  export interface ServerResponse extends NodeJS.WritableStream {
    statusCode: number;
    destroyed?: boolean;
    writableEnded?: boolean;
    setHeader(name: string, value: string | number | readonly string[]): this;
    writeHead(statusCode: number, headers?: Record<string, string | number>): this;
    end(chunk?: string | Uint8Array, cb?: () => void): this;
    once(event: string, listener: (...args: any[]) => void): this;
  }

  export interface AddressInfo {
    address: string;
    family: string;
    port: number;
  }

  export interface Server {
    listen(port: number, host: string, listeningListener?: () => void): this;
    address(): AddressInfo | string | null;
    close(cb?: (err?: Error) => void): this;
    closeAllConnections?(): void;
    closeIdleConnections?(): void;
    on(event: string, listener: (...args: any[]) => void): this;
  }

  export function createServer(
    listener: (req: IncomingMessage, res: ServerResponse) => void,
  ): Server;
}

declare module 'node:net' {
  export interface Socket {
    on(event: string, listener: (...args: any[]) => void): this;
    write(data: string | Uint8Array): boolean;
    destroy(): this;
    end(): this;
  }

  export function createConnection(port: number, host?: string, connectListener?: () => void): Socket;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array, inputEncoding?: string): this;
    digest(encoding: 'base64url' | 'hex' | 'base64'): string;
    digest(): Buffer;
  }

  export function randomBytes(size: number): Buffer;
  export function createHash(algorithm: string): Hash;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

declare module 'node:fs/promises' {
  export interface Stats {
    readonly mode: number;
    readonly size: number;
    isFile(): boolean;
    isDirectory(): boolean;
  }

  export function mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<string | undefined>;
  export function chmod(path: string, mode: number): Promise<void>;
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function writeFile(
    path: string,
    data: string | Uint8Array,
    options?: 'utf8' | { encoding?: 'utf8'; mode?: number },
  ): Promise<void>;
  export function rename(oldPath: string, newPath: string): Promise<void>;
  export function unlink(path: string): Promise<void>;
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  export function mkdtemp(prefix: string): Promise<string>;
  export function stat(path: string): Promise<Stats>;
  export function access(path: string): Promise<void>;
  export function copyFile(src: string, dest: string): Promise<void>;
  export function symlink(target: string, path: string, type?: string): Promise<void>;
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function realpathSync(path: string): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

declare module 'node:child_process' {
  export interface SpawnOptions {
    detached?: boolean;
    stdio?: 'ignore' | 'pipe' | 'inherit';
    windowsHide?: boolean;
  }

  export interface ChildProcess {
    unref(): void;
    on(event: string, listener: (...args: any[]) => void): this;
  }

  export interface ExecFileSyncOptions {
    cwd?: string;
    stdio?: 'ignore' | 'pipe' | 'inherit';
    shell?: boolean;
    encoding?: 'utf8';
    env?: NodeJS.ProcessEnv;
  }

  export function spawn(
    command: string,
    args?: readonly string[],
    options?: SpawnOptions,
  ): ChildProcess;
  export function execFileSync(
    file: string,
    args: readonly string[],
    options: ExecFileSyncOptions & { encoding: 'utf8' },
  ): string;
  export function execFileSync(
    file: string,
    args?: readonly string[],
    options?: ExecFileSyncOptions,
  ): Buffer;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string, ext?: string): string;
  export function isAbsolute(path: string): boolean;
}

declare module 'node:os' {
  export function homedir(): string;
  export function tmpdir(): string;
}

declare module 'node:readline' {
  export interface ReadLineOptions {
    input: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
    crlfDelay?: number;
    terminal?: boolean;
  }

  export interface Interface {
    on(event: 'line', listener: (line: string) => void): this;
    on(event: 'close', listener: () => void): this;
    close(): void;
  }

  export function createInterface(options: ReadLineOptions): Interface;
}

declare module 'node:stream' {
  export class PassThrough implements NodeJS.ReadableStream, NodeJS.WritableStream {
    write(chunk: string | Uint8Array, cb?: (err?: Error | null) => void): boolean;
    end(chunk?: string | Uint8Array, cb?: () => void): this;
    on(event: string, listener: (...args: any[]) => void): this;
    once(event: string, listener: (...args: any[]) => void): this;
    off(event: string, listener: (...args: any[]) => void): this;
    removeListener(event: string, listener: (...args: any[]) => void): this;
    resume(): this;
    pause(): this;
  }
}
