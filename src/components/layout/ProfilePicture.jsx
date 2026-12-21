'use client';

import { useState } from 'react';
import Image from 'next/image';
import styles from './TopNav.module.css';

/** The person's Google picture, or their initials when there is none or it does not load. */
export function ProfilePicture({ src, initials }) {
  const [failedSrc, setFailedSrc] = useState(null);
  return (
    <span className={styles.avatar}>
      {src && src !== failedSrc ? (
        <Image
          src={src}
          alt=""
          width={30}
          height={30}
          unoptimized
          referrerPolicy="no-referrer"
          className={styles.avatarImage}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        initials
      )}
    </span>
  );
}
