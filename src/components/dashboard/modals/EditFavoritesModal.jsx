
'use client';

import { useState } from 'react';
import { GripVertical, X } from 'lucide-react';
import styles from './EditFavoritesModal.module.css';

export function EditFavoritesModal({ isOpen, onClose, accounts, favoriteAccountIds, onSave }) {
  const [favorites, setFavorites] = useState(() => {
    if (!favoriteAccountIds || favoriteAccountIds.length === 0) {
      return accounts.map(a => a.id);
    }
    return favoriteAccountIds;
  });

  if (!isOpen) return null;

  const toggleFavorite = (id) => {
    const next = favorites.includes(id) ? favorites.filter(item => item !== id) : [...prevOrNext(favorites, id)];
    setFavorites(next);
    onSave(next);
  };

  function prevOrNext(arr, id) {
    return [...arr, id];
  }

  const sortedAccounts = [...accounts].sort((a, b) => {
    const aIndex = favorites.indexOf(a.id);
    const bIndex = favorites.indexOf(b.id);
    if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
    if (aIndex !== -1) return -1;
    if (bIndex !== -1) return 1;
    return 0;
  });

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.header}>
          <h2 className={styles.title}>Edit account list</h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--accent-emerald)', fontWeight: '600', cursor: 'pointer' }}>
            Done
          </button>
        </div>
        <div className={styles.list}>
          {sortedAccounts.map(account => {
            const isFav = favorites.includes(account.id);
            return (
              <div key={account.id} className={styles.row}>
                <input 
                  type="checkbox" 
                  checked={isFav} 
                  onChange={() => toggleFavorite(account.id)}
                  className={styles.checkbox}
                />
                <span className={styles.label}>{account.nickname || account.accountName || account.accountType}</span>
                <GripVertical className={styles.dragHandle} size={20} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}