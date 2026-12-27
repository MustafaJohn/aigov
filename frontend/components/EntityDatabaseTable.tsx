'use client';

import React, { useState } from 'react';
import { Download, Plus, Search, Trash2 } from 'lucide-react';
import { CustomAnnotationCategory, DetectedEntity, GDPRCategory } from '../lib/types';
import { buildEntitiesCSV, downloadTextFile, getEntityGDPRCategory } from '../lib/restore';
import { Badge, Button, cx, GDPR_FILTER_OPTIONS, GdprBadge, IconButton, inputClass, MANUAL_TYPES, Token, typeLabel } from './ui';

interface EntityDatabaseTableProps {
  entities: DetectedEntity[];
  customCategories?: CustomAnnotationCategory[];
  onToggleEntity: (entityId: string) => void;
  onRemoveEntity: (entityId: string) => void;
  onAddManualEntity: (text: string, blockId?: string, entityType?: string) => void;
}

export const EntityDatabaseTable: React.FC<EntityDatabaseTableProps> = ({
  entities,
  customCategories = [],
  onToggleEntity,
  onRemoveEntity,
  onAddManualEntity,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [selectedGdpr, setSelectedGdpr] = useState<'ALL' | GDPRCategory>('ALL');
  const [newTerm, setNewTerm] = useState<string>('');
  const [newTermType, setNewTermType] = useState<string>('PERSON');

  const types = Array.from(new Set(entities.map((e) => e.type)));

  const filtered = entities.filter((ent) => {
    if (selectedGdpr !== 'ALL' && getEntityGDPRCategory(ent) !== selectedGdpr) return false;
    if (selectedType !== 'ALL' && ent.type !== selectedType) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        ent.text.toLowerCase().includes(q) ||
        ent.placeholder.toLowerCase().includes(q) ||
        ent.type.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerm.trim()) return;
    onAddManualEntity(newTerm.trim(), undefined, newTermType);
    setNewTerm('');
  };

  const handleExportCSV = () => {
    downloadTextFile(buildEntitiesCSV(entities), 'detected-items.csv');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <input
              type="search"
              aria-label="Search detected items"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search text or placeholder"
              className={cx(inputClass, 'w-full h-9 pl-9')}
            />
          </div>
          <select
            aria-label="Filter by data category"
            value={selectedGdpr}
            onChange={(e) => setSelectedGdpr(e.target.value as 'ALL' | GDPRCategory)}
            className={cx(inputClass, 'h-9 w-auto')}
          >
            {GDPR_FILTER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by type"
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className={cx(inputClass, 'h-9 w-auto')}
          >
            <option value="ALL">All types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {typeLabel(t)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleAddSubmit} className="flex items-center gap-1.5">
            <label htmlFor="db-new-term" className="sr-only">
              Add an item to mask
            </label>
            <input
              id="db-new-term"
              type="text"
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Add an item to mask"
              className={cx(inputClass, 'h-9 w-44')}
            />
            <select
              aria-label="Type"
              value={newTermType}
              onChange={(e) => setNewTermType(e.target.value)}
              className={cx(inputClass, 'h-9 w-auto')}
            >
              {MANUAL_TYPES.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.label}
                </option>
              ))}
              {customCategories.map((cat) => (
                <option key={cat.id} value={cat.typeKey}>
                  {cat.name}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" variant="primary" disabled={!newTerm.trim()} icon={<Plus className="h-4 w-4" />} className="h-9">
              Add
            </Button>
          </form>
          <Button size="sm" variant="secondary" icon={<Download className="h-4 w-4" />} onClick={handleExportCSV} className="h-9">
            Export CSV
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-raise">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Every detected and added item, with the placeholder it becomes</caption>
            <thead>
              <tr className="border-b border-line bg-vellum text-xs text-muted">
                <th scope="col" className="w-20 px-4 py-2.5 font-medium">
                  Masked
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Original text
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Type
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Category
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Placeholder
                </th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">
                  Confidence
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Origin
                </th>
                <th scope="col" className="w-14 px-4 py-2.5">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted">
                    Nothing matches this search.
                  </td>
                </tr>
              ) : (
                filtered.map((ent) => (
                  <tr key={ent.id} className={cx('hover:bg-vellum/60', !ent.is_active && 'bg-caution-tint/50')}>
                    <td className="px-4 py-2">
                      <input
                        type="checkbox"
                        checked={ent.is_active}
                        onChange={() => onToggleEntity(ent.id)}
                        aria-label={`Mask ${ent.text}`}
                        className="h-4 w-4 accent-seal cursor-pointer"
                      />
                    </td>
                    <td className="max-w-xs truncate px-4 py-2 font-medium text-ink" title={ent.text}>
                      {ent.text}
                    </td>
                    <td className="px-4 py-2 text-muted">{typeLabel(ent.type)}</td>
                    <td className="px-4 py-2">
                      <GdprBadge entity={ent} quietDefault />
                    </td>
                    <td className="px-4 py-2">
                      {ent.is_active ? <Token>{ent.placeholder}</Token> : <span className="text-xs font-medium text-caution">Unmasked</span>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted">{(ent.confidence * 100).toFixed(0)}%</td>
                    <td className="px-4 py-2 text-xs text-muted">
                      {ent.is_manual ? <Badge tone="manual">Manual</Badge> : 'Detected'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <IconButton
                        label={`Remove ${ent.text}`}
                        onClick={() => onRemoveEntity(ent.id)}
                        className="h-7 w-7 hover:bg-danger-tint hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap justify-between gap-2 border-t border-line bg-vellum px-4 py-2 text-xs text-muted">
          <span className="tabular-nums">
            Showing <strong className="font-medium text-ink">{filtered.length}</strong> of {entities.length}
          </span>
          <span>CSV exports include original personal data.</span>
        </div>
      </div>
    </div>
  );
};
