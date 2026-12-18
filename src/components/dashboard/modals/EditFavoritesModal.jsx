'use client';

import { useState } from 'react';
import { GripVertical } from 'lucide-react';
import styles from './EditFavoritesModal.module.css';

export function EditFavoritesModal({ isOpen, onClose, accounts, favoriteAccountIds, onSave }) {
  const [favorites, setFavorites] = useState(() => {
    if (!favoriteAccountIds || favoriteAccountIds.length === 0) {
      return accounts.map((a) => a.id);
    }
    return favoriteAccountIds;
  });

  const [draggedIdx, setDraggedIdx] = useState(null);

  if (!isOpen) return null;

  const toggleFavorite = (id) => {
    const next = favorites.includes(id)
      ? favorites.filter((item) => item !== id)
      : [...favorites, id];
    setFavorites(next);
    onSave(next);
  };

  const handleDragStart = (e, index) => {
    setDraggedIdx(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, index) => {
    e.preventDefault();
    if (draggedIdx === null || draggedIdx === index) return;

    const newFavs = [...favorites];
    const draggedItem = newFavs[draggedIdx];
    newFavs.splice(draggedIdx, 1);
    newFavs.splice(index, 0, draggedItem);

    setDraggedIdx(index);
    setFavorites(newFavs);
    onSave(newFavs);
  };

  const handleDragEnd = () => {
    setDraggedIdx(null);
  };

  // Group into ordered favorites list and remaining unselected
  const orderedFavAccounts = favorites
    .map((id) => accounts.find((a) => a.id === id))
    .filter(Boolean);

  const unselectedAccounts = accounts.filter((a) => !favorites.includes(a.id));

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h2 className={styles.title}>Edit account list</h2>
          <button type="button" className={styles.doneBtn} onClick={onClose}>
            Done
          </button>
        </div>

        <div className={styles.sectionTitle}>Favourites</div>

        <div className={styles.list}>
          {orderedFavAccounts.map((account, index) => {
            const label = account.nickname || account.accountName || account.accountType;
            return (
              <div
                key={account.id}
                className={styles.row}
                draggable
                onDragStart={(e) => handleDragStart(e, index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
              >
                <input
                  type="checkbox"
                  checked={true}
                  onChange={() => toggleFavorite(account.id)}
                  className={styles.checkbox}
                  aria-label={`Toggle favorite for ${label}`}
                />
                <span className={styles.label}>{label}</span>
                <GripVertical className={styles.dragHandle} size={20} />
              </div>
            );
          })}

          {unselectedAccounts.length > 0 && (
            <>
              <div className={styles.sectionTitle} style={{ marginTop: 14 }}>
                More accounts
              </div>
              {unselectedAccounts.map((account) => {
                const label = account.nickname || account.accountName || account.accountType;
                return (
                  <div key={account.id} className={styles.row}>
                    <input
                      type="checkbox"
                      checked={false}
                      onChange={() => toggleFavorite(account.id)}
                      className={styles.checkbox}
                      aria-label={`Toggle favorite for ${label}`}
                    />
                    <span className={styles.label}>{label}</span>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
