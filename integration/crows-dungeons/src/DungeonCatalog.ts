import * as fs from "node:fs";
import * as path from "node:path";
import type {
  CatalogAnchor,
  CatalogCell,
  DungeonCatalogRoot,
} from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";

export class DungeonCatalog {
  readonly root: DungeonCatalogRoot;
  private readonly byCellDesc = new Map<string, CatalogCell>();
  private readonly byEditorId = new Map<string, CatalogCell>();

  constructor(root: DungeonCatalogRoot) {
    this.root = root;
    for (const cell of root.cells || []) {
      const key = normalizeFormDesc(cell.cellFormDesc);
      this.byCellDesc.set(key, cell);
      if (cell.editorId) {
        this.byEditorId.set(cell.editorId.trim().toLowerCase(), cell);
      }
    }
  }

  static loadFromFile(filePath: string): DungeonCatalog {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as DungeonCatalogRoot;
    if (!raw || typeof raw.version !== "number" || !Array.isArray(raw.cells)) {
      throw new Error(`invalid dungeon catalog: ${filePath}`);
    }
    return new DungeonCatalog(raw);
  }

  static tryLoad(filePath: string | undefined | null): DungeonCatalog | null {
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      return DungeonCatalog.loadFromFile(filePath);
    } catch {
      return null;
    }
  }

  getCellByFormDesc(cellFormDesc: string): CatalogCell | undefined {
    return this.byCellDesc.get(normalizeFormDesc(cellFormDesc));
  }

  getCellByEditorId(editorId: string): CatalogCell | undefined {
    return this.byEditorId.get(String(editorId || "").trim().toLowerCase());
  }

  resolveCell(cellOrEditorId: string): CatalogCell | undefined {
    return (
      this.getCellByFormDesc(cellOrEditorId) ||
      this.getCellByEditorId(cellOrEditorId)
    );
  }

  getAnchors(cellFormDesc: string): CatalogAnchor[] {
    const cell = this.getCellByFormDesc(cellFormDesc);
    return cell ? [...cell.anchors] : [];
  }
}

export function defaultCatalogPath(configRoot?: string): string {
  const root = configRoot || path.join(__dirname, "..", "..");
  return path.join(root, "generated", "dungeon-catalog.json");
}
