import type * as React from 'react';
import type { ReactNode } from 'react';
import styles from '../../../pages/scm-v2/SalesOrderNew.module.css';

export const FormCard = ({ title, actions, children }: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <section className={styles.card}>
    <header className={styles.cardHeader}>
      <h2 className={styles.cardTitle}>{title}</h2>
      {actions}
    </header>
    <div className={styles.cardBody}>{children}</div>
  </section>
);

export const FormGrid = ({ children }: { children: ReactNode }) => (
  <div className={styles.formGrid4}>{children}</div>
);

export const FormField = ({ label, required, hint, span, children }: {
  label: string;
  required?: boolean;
  hint?: string;
  span?: number;
  children: ReactNode;
}) => (
  <label className={styles.field} style={span && span > 1 ? { gridColumn: `span ${span}` } : undefined}>
    <span className={`${styles.fieldLabel}${required ? ` ${styles.fieldLabelReq}` : ''}`}>
      {label}{required && <span className={styles.req}> *</span>}
    </span>
    {children}
    {hint && (
      <span style={{ marginTop: 4, fontSize: '10.5px', color: 'var(--fg-muted)', lineHeight: 1.3 }}>{hint}</span>
    )}
  </label>
);

export const FormInput = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={`${styles.fieldInput}${props.className ? ` ${props.className}` : ''}`} />
);

export default FormCard;
