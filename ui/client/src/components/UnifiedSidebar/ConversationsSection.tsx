/* W2: Projects/Cells use the existing LibreChat UnifiedSidebar panel. */
import { memo } from 'react';
import BioHarnessProjectSidebar from '~/host/BioHarnessProjectSidebar';

const ConversationsSection = memo(() => <BioHarnessProjectSidebar />);

ConversationsSection.displayName = 'ConversationsSection';

export default ConversationsSection;
