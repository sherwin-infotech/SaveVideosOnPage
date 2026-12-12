/**
 * Minimal structural types for the Origin Private File System and the File
 * System Access API. Keeping them local avoids depending on a specific
 * TypeScript DOM lib version and makes fake handles trivial in tests.
 */

export interface FileSystemWritableLike {
  write(data: Uint8Array | ArrayBuffer | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface FileSystemFileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<FileSystemWritableLike>;
}

export interface FileSystemDirectoryHandleLike {
  readonly name: string;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandleLike>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemFileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries?(): AsyncIterableIterator<
    [string, FileSystemFileHandleLike | FileSystemDirectoryHandleLike]
  >;
  values?(): AsyncIterableIterator<
    FileSystemFileHandleLike | FileSystemDirectoryHandleLike
  >;
}

export interface StorageManagerLike {
  estimate?(): Promise<{ usage?: number; quota?: number }>;
  persist?(): Promise<boolean>;
  persisted?(): Promise<boolean>;
  getDirectory?(): Promise<FileSystemDirectoryHandleLike>;
}

export interface SaveFilePickerOptionsLike {
  suggestedName?: string;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
  excludeAcceptAllOption?: boolean;
}

export interface FilePickerWindow {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptionsLike,
  ) => Promise<FileSystemFileHandleLike>;
}

export function readWritableFileStream(
  handle: FileSystemFileHandleLike,
): Promise<FileSystemWritableLike> {
  return handle.createWritable();
}

/** Streams a File from private storage without buffering it into RAM. */
export function streamFromFile(file: File): ReadableStream<Uint8Array> {
  if (typeof file.stream === 'function') {
    return file.stream() as unknown as ReadableStream<Uint8Array>;
  }
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const buffer = await file.arrayBuffer();
      const chunkSize = 1024 * 1024;
      for (let offset = 0; offset < buffer.byteLength; offset += chunkSize) {
        controller.enqueue(
          new Uint8Array(buffer.slice(offset, offset + chunkSize)),
        );
      }
      controller.close();
    },
  });
}
