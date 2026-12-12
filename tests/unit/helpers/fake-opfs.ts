import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemWritableLike,
} from '@/engines/storage/file-system-types';

class FakeFileHandle implements FileSystemFileHandleLike {
  readonly name: string;
  data: Uint8Array = new Uint8Array(0);

  constructor(name: string) {
    this.name = name;
  }

  async getFile(): Promise<File> {
    return new File([this.data as unknown as BlobPart], this.name, {
      type: 'application/octet-stream',
    });
  }

  async createWritable(): Promise<FileSystemWritableLike> {
    let buffered: Uint8Array[] = [];
    return {
      write: async (data) => {
        if (typeof data === 'string') {
          buffered.push(new TextEncoder().encode(data));
        } else if (data instanceof Uint8Array) {
          buffered.push(data.slice());
        } else if (data instanceof ArrayBuffer) {
          buffered.push(new Uint8Array(data.slice(0)));
        } else {
          buffered.push(new Uint8Array(await data.arrayBuffer()));
        }
      },
      close: async () => {
        const total = buffered.reduce((sum, part) => sum + part.byteLength, 0);
        const next = new Uint8Array(total);
        let offset = 0;
        for (const part of buffered) {
          next.set(part, offset);
          offset += part.byteLength;
        }
        this.data = next;
        buffered = [];
      },
      abort: async () => {
        buffered = [];
      },
    };
  }
}

class FakeDirectoryHandle implements FileSystemDirectoryHandleLike {
  readonly name: string;
  readonly files = new Map<string, FakeFileHandle>();
  readonly directories = new Map<string, FakeDirectoryHandle>();
  failNextWrite = false;

  constructor(name = 'root') {
    this.name = name;
  }

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandleLike> {
    const existing = this.directories.get(name);
    if (existing) return existing;
    if (!options?.create) throw new Error(`Missing directory: ${name}`);
    const created = new FakeDirectoryHandle(name);
    this.directories.set(name, created);
    return created;
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemFileHandleLike> {
    const existing = this.files.get(name);
    if (existing) return existing;
    if (!options?.create) throw new Error(`Missing file: ${name}`);
    const created = new FakeFileHandle(name);
    this.files.set(name, created);
    return created;
  }

  async removeEntry(name: string): Promise<void> {
    if (this.files.delete(name)) return;
    if (this.directories.delete(name)) return;
    throw new Error(`Missing entry: ${name}`);
  }

  async *entries(): AsyncIterableIterator<
    [string, FileSystemFileHandleLike | FileSystemDirectoryHandleLike]
  > {
    for (const [name, file] of this.files) yield [name, file];
    for (const [name, dir] of this.directories) yield [name, dir];
  }
}

export function createFakeOpfsRoot(): FakeDirectoryHandle {
  return new FakeDirectoryHandle();
}

export { FakeDirectoryHandle };
