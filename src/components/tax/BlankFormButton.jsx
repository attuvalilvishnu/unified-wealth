'use client';

import { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { BLANK_FORMS, blankFormPage, fetchBlankForm } from '@/lib/tax/blankForms';
import { saveFile } from '@/lib/tax/t1Return';
import { PdfPreview } from './PdfPreview';
import previewStyles from './FilingHelperModal.module.css';
import styles from './ProofList.module.css';

/**
 * A button that gets a blank CRA form (see blankForms.js) from canada.ca when pressed, shows it,
 * and offers to download it. Nothing is stored: each press reads CRA's page again for its latest.
 */
export function BlankFormButton({ form, taxYear, label = 'Blank form' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={styles.add}
        onClick={() => setOpen(true)}
        aria-label={`Preview and download a blank ${form} from CRA`}
      >
        <FileText size={13} aria-hidden="true" />
        {label}
      </button>
      {open && <BlankFormPreview form={form} taxYear={taxYear} onClose={() => setOpen(false)} />}
    </>
  );
}

function BlankFormPreview({ form, taxYear, onClose }) {
  const [state, setState] = useState({ loading: true });
  const { name, who } = BLANK_FORMS[form];

  useEffect(() => {
    let live = true;
    let url = '';
    fetchBlankForm(form, taxYear)
      .then((got) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([got.bytes], { type: 'application/pdf' }));
        setState({ ...got, url });
      })
      .catch(
        (error) =>
          live &&
          setState({
            error: error.message || `Couldn’t get ${form} from canada.ca.`,
          }),
      );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [form, taxYear]);

  const older = state.year && BLANK_FORMS[form].yearly && state.year < Number(taxYear);
  return (
    <Modal open onClose={onClose} page={Boolean(state.url)} title={`${form} · ${name}`}>
      <div className={previewStyles.previewBar}>
        <Button
          variant="primary"
          size="sm"
          disabled={!state.bytes}
          onClick={() => saveFile(state.fileName, state.bytes, 'application/pdf')}
        >
          <Download size={14} aria-hidden="true" />
          Download {form}
          {state.year ? ` (${state.year})` : ''}
        </Button>
        <a className={previewStyles.craLink} href={state.page || blankFormPage(form)} target="_blank" rel="noreferrer">
          <ExternalLink size={13} aria-hidden="true" />
          CRA’s page for {form}
        </a>
      </div>
      <p className={previewStyles.needs} role="status">
        {state.loading
          ? `Getting CRA’s latest ${form} from canada.ca…`
          : state.error
            ? state.error
            : `CRA’s latest ${form}${state.year ? ` (${state.year} version)` : ''}, downloaded from canada.ca just now. ${
                older ? `The ${taxYear} version isn’t out yet: check CRA’s page before you file. ` : ''
              }${who}`}
      </p>
      {state.loading && (
        <p className={previewStyles.pdfFallback}>
          <Loader2 size={16} className={previewStyles.spin} aria-hidden="true" />
        </p>
      )}
      {state.url && (
        <div className={previewStyles.withNote}>
          <PdfPreview url={state.url} title={`${form} preview`} />
        </div>
      )}
    </Modal>
  );
}
