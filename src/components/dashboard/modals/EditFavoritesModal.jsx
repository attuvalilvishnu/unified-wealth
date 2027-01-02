'use client';

import { useState } from 'react';
import { GripVertical, ListChecks, ListX } from 'lucide-react';
import { createPortal } from 'react-dom';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';
import {
  cleanAccountLabel,
  formatAccountBrokerLabel,
} from '@/lib/portfolio/accountLabel';
import styles from './EditFavoritesModal.module.css';
import { useBrokerageLabel } from '@/components/layout/PreferencesContext';

function getAccountIdsInOrder(accounts, favoriteAccountIds) {
  const accountIds = accounts.map((account) => account.id);
  const favoriteIds = Array.isArray(favoriteAccountIds)
    ? favoriteAccountIds.filter((id) => accountIds.includes(id))
    : [];
  return [...favoriteIds, ...accountIds.filter((id) => !favoriteIds.includes(id))];
}

export function EditFavoritesModal({ isOpen, onClose, accounts, favoriteAccountIds, onSave }) {
  const brokerageLabel = useBrokerageLabel();
  const [selectedIds, setSelectedIds] = useState(() =>
    Array.isArray(favoriteAccountIds)
      ? favoriteAccountIds.filter((id) => accounts.some((account) => account.id === id))
      : []
  );
  const [accountOrder, setAccountOrder] = useState(() =>
    getAccountIdsInOrder(accounts, favoriteAccountIds)
  );
  const [draggedId, setDraggedId] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  usePageScrollLock(isOpen);

  if (!isOpen || typeof document === 'undefined') return null;

  const orderedAccounts = accountOrder
    .map((id) => accounts.find((account) => account.id === id))
    .filter(Boolean);
  const selectedCount = selectedIds.length;

  const toggleFavorite = (id) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
    setSaveError('');
  };

  const handleDragStart = (event, id) => {
    setDraggedId(id);
    event.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (event, targetId) => {
    event.preventDefault();
    if (!draggedId || draggedId === targetId) return;

    setAccountOrder((current) => {
      const next = [...current];
      const sourceIndex = next.indexOf(draggedId);
      const targetIndex = next.indexOf(targetId);
      if (sourceIndex === -1 || targetIndex === -1) return current;
      next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, draggedId);
      return next;
    });
  };

  const handleDone = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const selectedInOrder = orderedAccounts
        .filter((account) => selectedIds.includes(account.id))
        .map((account) => account.id);
      await onSave(selectedInOrder);
      onClose();
    } catch (error) {
      setSaveError(error?.message || 'Could not save favorite accounts.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className={styles.overlay} onClick={saving ? undefined : onClose}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-favorites-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.heading}>
            <h2 className={styles.title} id="edit-favorites-title">
              Edit account list
            </h2>
            <p className={styles.subtitle}>Choose which accounts to feature on your dashboard.</p>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.doneBtn}
              onClick={handleDone}
              disabled={saving}
            >
              {saving ? 'Saving...' : 'Done'}
            </button>
          </div>
        </div>

        {saveError && (
          <div className={styles.saveError} role="alert">
            {saveError}
          </div>
        )}

        <div className={styles.listToolbar}>
          <span className={styles.selectionCount}>
            {selectedCount} of {accounts.length} selected
          </span>
          <div className={styles.bulkActions}>
            <button
              type="button"
              className={styles.bulkButton}
              onClick={() => {
                setSelectedIds(orderedAccounts.map((account) => account.id));
                setSaveError('');
              }}
              disabled={saving || selectedCount === accounts.length}
            >
              <ListChecks size={15} aria-hidden="true" />
              Select all
            </button>
            <button
              type="button"
              className={styles.bulkButton}
              onClick={() => {
                setSelectedIds([]);
                setSaveError('');
              }}
              disabled={saving || selectedCount === 0}
            >
              <ListX size={15} aria-hidden="true" />
              Deselect all
            </button>
          </div>
        </div>

        {selectedCount === 0 && (
          <p className={styles.emptyHint}>
            No favourites selected. The dashboard will show its default account list.
          </p>
        )}

        <div className={styles.list}>
          {orderedAccounts.map((account) => {
            const label = cleanAccountLabel(account);
            const checked = selectedIds.includes(account.id);

            return (
              <div
                key={account.id}
                className={styles.row}
                draggable={checked}
                onDragStart={(event) => handleDragStart(event, account.id)}
                onDragOver={(event) => handleDragOver(event, account.id)}
                onDragEnd={() => setDraggedId(null)}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleFavorite(account.id)}
                  className={styles.checkbox}
                  aria-label={`Toggle favorite for ${label}`}
                  disabled={saving}
                />
                <span className={styles.accountDetails}>
                  <span className={styles.label}>{label}</span>
                  <span className={styles.accountMeta}>{formatAccountBrokerLabel(account, brokerageLabel)}</span>
                </span>
                {checked && (
                  <GripVertical
                    className={styles.dragHandle}
                    size={20}
                    aria-label={`Reorder ${label}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
