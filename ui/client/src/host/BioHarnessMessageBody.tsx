/**
 * Host substitutions inside a LibreChat message row: a delegation batch becomes a compact chip,
 * and Core's delivery confirmation becomes the conclusion card (not upstream LibreChat code).
 */
import React, { type ReactNode } from 'react';
import type { TMessage } from 'librechat-data-provider';
import { DelegateBatchMessage } from './BioHarnessDelegateBatch';
import { ConclusionMessage } from './BioHarnessConclusionCard';

export default function BioHarnessMessageBody({ message, children }: {
  message: TMessage;
  children: ReactNode;
}) {
  return (
    <ConclusionMessage message={message}>
      <DelegateBatchMessage message={message}>{children}</DelegateBatchMessage>
    </ConclusionMessage>
  );
}
