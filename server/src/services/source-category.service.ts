import { randomUUID } from "node:crypto";
import { defaultDimensionColor, dimensionNameKey, LifeDimensionStore } from "./life-dimension.store";
import { YouTubeSyncStore, type SourceCategory } from "./youtube-sync.store";

export class SourceCategoryService {
  constructor(
    readonly dimensions = new LifeDimensionStore(),
    private readonly library = new YouTubeSyncStore(),
  ) {}

  ensureMigrated(): void {
    this.library.migrateSourceCategories((categories) => this.dimensions.importSourceCategories(categories));
  }

  list(): SourceCategory[] {
    this.ensureMigrated();
    const memberships = this.library.listSourceDimensionMemberships();
    return this.dimensions.list().map(({ id, name }) => ({ id, name, sourceKeys: memberships.get(id) ?? [] }));
  }

  create(name: string): boolean {
    this.ensureMigrated();
    if (this.dimensions.list().some((dimension) => dimensionNameKey(dimension.name) === dimensionNameKey(name))) return false;
    this.dimensions.create({ name, color: defaultDimensionColor }, randomUUID());
    return true;
  }

  rename(id: number, name: string): 'updated' | 'duplicate' | 'missing' {
    this.ensureMigrated();
    const dimensions = this.dimensions.list();
    const dimension = dimensions.find((item) => item.id === id);
    if (!dimension) return 'missing';
    if (dimensions.some((item) => item.id !== id && dimensionNameKey(item.name) === dimensionNameKey(name))) return 'duplicate';
    return this.dimensions.update(id, { name, color: dimension.color }) ? 'updated' : 'missing';
  }

  delete(id: number): boolean {
    this.ensureMigrated();
    const deleted = this.dimensions.delete(id);
    this.library.removeSourceDimension(id);
    return deleted;
  }

  setMemberships(sourceKey: string, ids: readonly number[]): 'updated' | 'missing-source' | 'missing-category' {
    this.ensureMigrated();
    const currentIds = new Set(this.dimensions.list().map(({ id }) => id));
    if (ids.some((id) => !currentIds.has(id))) return 'missing-category';
    return this.library.setSourceDimensions(sourceKey, ids);
  }

  legacyIds(): Map<number, number> {
    this.ensureMigrated();
    return this.dimensions.sourceCategoryDimensionIds();
  }
}

export const sourceCategories = new SourceCategoryService();
