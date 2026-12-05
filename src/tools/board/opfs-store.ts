import { emptyBoard, type Board, type BoardStore } from "./store";

const FILE_NAME = "board.json";

/**
 * Origin Private File System store. Only usable inside a worker or page with
 * OPFS support; the Node stdio server uses MemoryBoardStore instead.
 */
export class OpfsBoardStore implements BoardStore {
  async load(): Promise<Board> {
    try {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(FILE_NAME);
      const text = await (await handle.getFile()).text();
      const parsed = JSON.parse(text) as Board;
      if (!parsed || !Array.isArray(parsed.cards)) return emptyBoard();
      return parsed;
    } catch {
      return emptyBoard();
    }
  }

  async save(board: Board): Promise<void> {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(FILE_NAME, { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Blob([JSON.stringify(board)], { type: "application/json" }));
    await writable.close();
  }
}
