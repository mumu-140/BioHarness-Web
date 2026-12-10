/* W2: Projects/Cells use the existing LibreChat UnifiedSidebar panel. */
import { memo } from 'react';
import BioHarnessResearchSidebar from '~/host/BioHarnessResearchSidebar';

const ConversationsSection = memo(() => <BioHarnessResearchSidebar />);

ConversationsSection.displayName = 'ConversationsSection';

export default ConversationsSection;
