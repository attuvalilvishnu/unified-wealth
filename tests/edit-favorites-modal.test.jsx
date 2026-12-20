import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditFavoritesModal } from '@/components/dashboard/modals/EditFavoritesModal';

const accounts = [
  {
    id: 'acct-qt-tfsa',
    brokerageName: 'Questrade',
    accountName: 'Tax-Free Savings',
    accountType: 'tfsa',
  },
  {
    id: 'acct-ws-rrsp',
    brokerageName: 'Wealthsimple',
    accountName: 'Retirement Account',
    accountType: 'RRSP',
  },
];

function renderModal({ favoriteAccountIds = ['acct-qt-tfsa'], onSave = vi.fn() } = {}) {
  const onClose = vi.fn();
  render(
    <EditFavoritesModal
      isOpen
      onClose={onClose}
      accounts={accounts}
      favoriteAccountIds={favoriteAccountIds}
      onSave={onSave}
    />
  );
  return { onClose, onSave };
}

describe('EditFavoritesModal', () => {
  it('shows broker and account type while keeping rows in place when selection changes', () => {
    renderModal();

    expect(screen.getByText('Questrade - tfsa')).toBeInTheDocument();
    expect(screen.getByText('Wealthsimple - RRSP')).toBeInTheDocument();

    const firstCheckbox = screen.getByRole('checkbox', {
      name: 'Toggle favorite for TFSA',
    });
    const secondCheckbox = screen.getByRole('checkbox', {
      name: 'Toggle favorite for RRSP',
    });
    const firstRow = firstCheckbox.parentElement;
    const secondRow = secondCheckbox.parentElement;

    fireEvent.click(firstCheckbox);
    fireEvent.click(secondCheckbox);

    expect(firstRow).toBeInTheDocument();
    expect(secondRow).toBeInTheDocument();
    expect(firstRow.compareDocumentPosition(secondRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('discards draft changes when Cancel is clicked', () => {
    const { onClose, onSave } = renderModal();

    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Toggle favorite for RRSP' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('renders the dialog in a document portal outside transformed application content', () => {
    const { container } = render(
      <div style={{ transform: 'translateY(0)' }}>
        <EditFavoritesModal
          isOpen
          onClose={vi.fn()}
          accounts={accounts}
          favoriteAccountIds={[]}
          onSave={vi.fn()}
        />
      </div>
    );

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(screen.getByRole('dialog').parentElement.parentElement).toBe(document.body);
  });

  it('selects or deselects every account and persists the draft only on Done', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { onClose } = renderModal({ onSave });

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }));
    expect(screen.getByText(/No favourites selected/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(['acct-qt-tfsa', 'acct-ws-rrsp']);
    });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
