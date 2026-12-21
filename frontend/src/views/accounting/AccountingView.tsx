import React, { useState } from 'react';
import { BookOpenCheck, CalendarDays, FilePlus2, FolderTree } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { ChartOfAccountsView } from './ChartOfAccountsView';
import { DailyJournalView } from './DailyJournalView';
import { JournalEntriesListView } from './JournalEntriesListView';
import { JournalEntryDetailView } from './JournalEntryDetailView';
import { NewJournalEntryView } from './NewJournalEntryView';

type AccountingSection = 'daily' | 'entries' | 'new' | 'chart';

interface AccountingViewProps {
  onDirtyChange: (dirty: boolean) => void;
}

export const AccountingView: React.FC<AccountingViewProps> = ({ onDirtyChange }) => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [section, setSection] = useState<AccountingSection>('daily');
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  if (!hasPermission('accounting.view')) {
    return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
  }

  const switchSection = (next: AccountingSection) => {
    setSelectedEntryId(null);
    setSection(next);
  };

  return (
    <div data-testid="accounting-module-view">
      {/* Sub-navigation bar inside Accounts module */}
      <nav className="accounting-subnav" aria-label={t('nav.accounts')}>
        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'daily' && !selectedEntryId ? 'active' : ''}`}
          onClick={() => switchSection('daily')}
          data-testid="acc-sub-daily"
        >
          <CalendarDays size={16} />
          <span>{t('accounting.subnav.dailyJournal')}</span>
        </button>

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'entries' && !selectedEntryId ? 'active' : ''}`}
          onClick={() => switchSection('entries')}
          data-testid="acc-sub-entries"
        >
          <BookOpenCheck size={16} />
          <span>{t('accounting.subnav.entries')}</span>
        </button>

        {canManage && (
          <button
            type="button"
            className={`accounting-subnav-btn ${section === 'new' && !selectedEntryId ? 'active' : ''}`}
            onClick={() => switchSection('new')}
            data-testid="acc-sub-new"
          >
            <FilePlus2 size={16} />
            <span>{t('accounting.subnav.newEntry')}</span>
          </button>
        )}

        <button
          type="button"
          className={`accounting-subnav-btn ${section === 'chart' && !selectedEntryId ? 'active' : ''}`}
          onClick={() => switchSection('chart')}
          data-testid="acc-sub-chart"
        >
          <FolderTree size={16} />
          <span>{t('accounting.subnav.chart')}</span>
        </button>
      </nav>

      {selectedEntryId ? (
        <JournalEntryDetailView
          entryId={selectedEntryId}
          onBack={() => setSelectedEntryId(null)}
          onOpenEntry={(id) => setSelectedEntryId(id)}
        />
      ) : section === 'daily' ? (
        <DailyJournalView
          onOpenEntry={(id) => setSelectedEntryId(id)}
          onNewEntry={() => switchSection('new')}
        />
      ) : section === 'entries' ? (
        <JournalEntriesListView
          onOpenEntry={(id) => setSelectedEntryId(id)}
          onNewEntry={() => switchSection('new')}
        />
      ) : section === 'new' ? (
        <NewJournalEntryView
          onCreated={(entry) => {
            setSelectedEntryId(entry.id);
            setSection('entries');
          }}
          onDirtyChange={onDirtyChange}
        />
      ) : (
        <ChartOfAccountsView />
      )}
    </div>
  );
};
