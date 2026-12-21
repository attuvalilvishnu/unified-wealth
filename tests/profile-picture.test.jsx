import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ProfilePicture } from '@/components/layout/ProfilePicture';
import { googlePictureOf } from '@/lib/auth/googlePicture';

const picture = 'https://lh3.googleusercontent.com/a/abc=s96-c';

it('shows the picture, and the initials when it does not load or there is none', () => {
  const { container, rerender } = render(<ProfilePicture src={picture} initials="SL" />);
  expect(container.querySelector('img')).toHaveAttribute('src', picture);
  expect(screen.queryByText('SL')).toBeNull();
  fireEvent.error(container.querySelector('img'));
  expect(screen.getByText('SL')).toBeInTheDocument();
  rerender(<ProfilePicture src={null} initials="SL" />);
  expect(container.querySelector('img')).toBeNull();
});

it('takes only pictures from Google', () => {
  const from = (avatar_url) => googlePictureOf({ user_metadata: { avatar_url } });
  expect(from(picture)).toBe(picture);
  expect(from('https://example.com/a.png')).toBeNull();
  expect(from('http://lh3.googleusercontent.com/a')).toBeNull();
  expect(from(undefined)).toBeNull();
  expect(googlePictureOf(null)).toBeNull();
});
