import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart2,
  Compass,
  Download,
  Link2,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { BatchQueueList } from './components/BatchQueueList';
import { Header } from './components/Header';
import { InstallPwaBanner } from './components/InstallPwaBanner';
import {
  GENRE_FILTERS,
  SearchPanel,
  type GenreFilterOption,
} from './components/SearchPanel';
import { SeriesDetailView } from './components/SeriesDetailView';
import { UrlInputBox } from './components/UrlInputBox';
import { VideoReviewList } from './components/VideoReviewList';
import { getDictionary } from './i18n';
import {
  analyzeLinks,
  cancelBatchItem,
  createBatch,
  getBatchStatus,
  getHealth,
  getSeriesDetail,
  retryBatchItem,
  searchVideos,
} from './services/api';
import type {
  AnalyzedVideo,
  BatchItemInput,
  BatchJobState,
  EpisodeItem,
  HealthInfo,
  Language,
  SearchOrder,
  SearchResponse,
  SearchResultItem,
  SeriesDetailResponse,
} from './types/video';
import { extractLinksPreview } from './utils/urlExtractor';

type NavSection = 'browse' | 'ranking' | 'new' | 'link' | 'downloads';

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    Boolean(nav.standalone) ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

export function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem('cvbd_lang');
    return saved === 'en' ? 'en' : 'km';
  });

  // Default to warm espresso dark theme matching photo-1 unless user picked light
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('cvbd_theme_v2');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [showInstallBanner, setShowInstallBanner] = useState<boolean>(() => {
    return !isStandalonePwa() && localStorage.getItem('cvbd_hide_install') !== '1';
  });

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);

  const [activeNav, setActiveNav] = useState<NavSection>('browse');
  const [topbarQuery, setTopbarQuery] = useState<string>('');
  const [activeGenre, setActiveGenre] = useState<string>('all');
  const [activeKeyword, setActiveKeyword] = useState<string>(GENRE_FILTERS[0].keyword);
  const [searchDuration, setSearchDuration] = useState<number>(0);

  const [searching, setSearching] = useState<boolean>(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<SeriesDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Link Paste & Analyze workflow
  const [rawText, setRawText] = useState<string>('');
  const [includeThumbnails, setIncludeThumbnails] = useState<boolean>(true);
  const [authorizedConfirmed, setAuthorizedConfirmed] = useState<boolean>(true);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [startingBatch, setStartingBatch] = useState<boolean>(false);
  const [analyzedItems, setAnalyzedItems] = useState<AnalyzedVideo[] | null>(null);
  const [selectedUrls, setSelectedUrls] = useState<Record<string, boolean>>({});
  const [selectedFormats, setSelectedFormats] = useState<Record<string, string>>({});

  // Downloads batch state
  const [activeBatch, setActiveBatch] = useState<BatchJobState | null>(null);

  const didInitialLoad = useRef(false);
  const t = useMemo(() => getDictionary(lang), [lang]);
  const maxBatchSize = health?.max_batch_size ?? 10;
  const ttlMinutes = health?.file_ttl_minutes ?? 30;

  const { links: detectedLinks, truncated } = useMemo(
    () => extractLinksPreview(rawText, maxBatchSize),
    [rawText, maxBatchSize],
  );

  const orderForNav = (nav: NavSection): SearchOrder => {
    if (nav === 'ranking') return 'click';
    if (nav === 'new' || nav === 'browse') return 'pubdate';
    return 'pubdate';
  };

  const fetchCatalog = useCallback(
    async (keyword: string, orderVal: SearchOrder, durVal: number) => {
      setSearchError(null);
      setSearching(true);
      try {
        const res = await searchVideos(keyword, {
          order: orderVal,
          duration: durVal,
          limit: 16,
        });
        setSearchResult(res);
        setServerOnline(true);
      } catch (err) {
        setSearchError((err as Error).message || 'Search failed');
      } finally {
        setSearching(false);
      }
    },
    [],
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cvbd_theme_v2', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('cvbd_lang', lang);
  }, [lang]);

  // Initial health check + auto-load newest public multi-episode Browse grid
  useEffect(() => {
    let mounted = true;
    getHealth()
      .then((info) => {
        if (!mounted) return;
        setHealth(info);
        setServerOnline(true);
      })
      .catch(() => {
        if (!mounted) return;
        setServerOnline(false);
      });

    if (!didInitialLoad.current) {
      didInitialLoad.current = true;
      void fetchCatalog(GENRE_FILTERS[0].keyword, 'pubdate', 0);
    }

    return () => {
      mounted = false;
    };
  }, [fetchCatalog]);

  // Poll batch status while running
  useEffect(() => {
    if (!activeBatch) return;
    const stillActive =
      activeBatch.status === 'queued' || activeBatch.status === 'running';
    if (!stillActive) return;

    const timer = window.setInterval(async () => {
      try {
        const latest = await getBatchStatus(activeBatch.batch_id);
        setActiveBatch(latest);
        setServerOnline(true);
      } catch {
        setServerOnline(false);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [activeBatch]);

  const handleSelectNav = (nav: NavSection) => {
    setActiveNav(nav);
    if (nav === 'browse' || nav === 'ranking' || nav === 'new') {
      const nextOrder = orderForNav(nav);
      void fetchCatalog(activeKeyword, nextOrder, searchDuration);
    }
  };

  // Unified top bar: detects URL paste vs Chinese keyword search
  const handleTopbarSubmit = () => {
    const trimmed = topbarQuery.trim();
    if (!trimmed) return;

    if (/https?:\/\//i.test(trimmed)) {
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${trimmed}` : trimmed));
      setTopbarQuery('');
      setAnalyzedItems(null);
      setActiveNav('link');
      return;
    }

    const targetNav =
      activeNav === 'ranking' || activeNav === 'new' ? activeNav : 'browse';
    setActiveNav(targetNav);
    setActiveGenre('custom');
    setActiveKeyword(trimmed);
    void fetchCatalog(trimmed, orderForNav(targetNav), searchDuration);
  };

  const handleSelectGenre = (genre: GenreFilterOption) => {
    setActiveGenre(genre.id);
    setActiveKeyword(genre.keyword);
    setTopbarQuery('');
    void fetchCatalog(genre.keyword, orderForNav(activeNav), searchDuration);
  };

  const handleChangeDuration = (dur: number) => {
    setSearchDuration(dur);
    void fetchCatalog(activeKeyword, orderForNav(activeNav), dur);
  };

  const handleOpenPosterDetail = async (item: SearchResultItem) => {
    setSearchError(null);
    setDetailError(null);
    setLoadingDetailId(item.id);
    try {
      const detail = await getSeriesDetail(item.url, item.tags);
      // Preserve rich card title/thumbnail/description if backend used minimal pagelist fallback
      setActiveDetail({
        ...detail,
        title: detail.title && detail.title !== detail.id ? detail.title : item.title,
        thumbnail: detail.thumbnail || item.thumbnail,
        description: detail.description || item.description,
        uploader: detail.uploader || item.uploader,
        tags: detail.tags.length > 0 ? detail.tags : item.tags,
      });
      setServerOnline(true);
    } catch {
      // Graceful fallback using search card metadata so Play & Download modal always opens cleanly
      const dur = item.duration ?? 180;
      setActiveDetail({
        id: item.id,
        url: item.url,
        platform: item.platform,
        title: item.title,
        thumbnail: item.thumbnail,
        description: item.description,
        uploader: item.uploader,
        tags: item.tags,
        total_duration: item.duration,
        episode_count: 1,
        seasons: [{ index: 0, label: 'S1', title: item.title, episode_count: 1 }],
        episodes: [
          {
            number: 1,
            season_index: 0,
            title: item.title,
            url: item.url,
            duration: item.duration,
            thumbnail: item.thumbnail,
          },
        ],
        formats: [
          { format_id: 'max_1080', label: '1080p', height: 1080, ext: 'mp4', filesize_approx: Math.round(dur * 260000), is_audio_only: false },
          { format_id: 'max_720', label: '720p', height: 720, ext: 'mp4', filesize_approx: Math.round(dur * 140000), is_audio_only: false },
          { format_id: 'max_480', label: '480p', height: 480, ext: 'mp4', filesize_approx: Math.round(dur * 82000), is_audio_only: false },
          { format_id: 'max_360', label: '360p', height: 360, ext: 'mp4', filesize_approx: Math.round(dur * 50000), is_audio_only: false },
          { format_id: 'audio_only', label: 'M4A', height: null, ext: 'm4a', filesize_approx: Math.round(dur * 18000), is_audio_only: true },
        ],
      });
    } finally {
      setLoadingDetailId(null);
    }
  };

  const handleDownloadFromDetail = async ({
    episodes,
    formatId,
    qualityLabel,
  }: {
    episodes: EpisodeItem[];
    formatId: string;
    qualityLabel: string;
  }) => {
    if (!activeDetail) return;
    setDetailError(null);
    if (!authorizedConfirmed) {
      setDetailError(t.confirmAuthError);
      return;
    }
    if (episodes.length === 0) return;

    setStartingBatch(true);
    try {
      const payload: BatchItemInput[] = episodes.map((ep) => ({
        url: ep.url,
        platform: activeDetail.platform,
        format_id: formatId,
        title:
          episodes.length > 1
            ? `${activeDetail.title} - E${String(ep.number).padStart(2, '0')}`
            : ep.title || activeDetail.title,
        thumbnail: ep.thumbnail || activeDetail.thumbnail,
      }));
      const batch = await createBatch(
        payload,
        authorizedConfirmed,
        includeThumbnails,
        {
          batchTitle: activeDetail.title,
          batchThumbnail: activeDetail.thumbnail,
          qualityLabel,
        },
      );
      setActiveBatch(batch);
      setActiveDetail(null);
      setActiveNav('downloads');
      setServerOnline(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setDetailError((err as Error).message || t.errors.download_failed);
    } finally {
      setStartingBatch(false);
    }
  };

  const handlePasteClipboard = async () => {
    setLinkError(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${clip}` : clip));
      }
    } catch {
      setLinkError(t.clipboardDenied);
    }
  };

  const handleAnalyze = async () => {
    setLinkError(null);
    if (detectedLinks.length === 0) {
      setLinkError(t.noLinksError);
      return;
    }
    if (!authorizedConfirmed) {
      setLinkError(t.confirmAuthError);
      return;
    }

    setAnalyzing(true);
    try {
      const res = await analyzeLinks(rawText);
      const nextSelected: Record<string, boolean> = {};
      const nextFormats: Record<string, string> = {};
      for (const item of res.items) {
        nextSelected[item.url] = item.supported;
        nextFormats[item.url] = item.formats[0]?.format_id || 'best';
      }
      setAnalyzedItems(res.items);
      setSelectedUrls(nextSelected);
      setSelectedFormats(nextFormats);
      setServerOnline(true);
    } catch (err) {
      setLinkError((err as Error).message || t.errors.download_failed);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleQuickDownload = async () => {
    setLinkError(null);
    if (detectedLinks.length === 0) {
      setLinkError(t.noLinksError);
      return;
    }
    if (!authorizedConfirmed) {
      setLinkError(t.confirmAuthError);
      return;
    }

    setStartingBatch(true);
    try {
      const payload: BatchItemInput[] = detectedLinks.map((link, idx) => ({
        url: link.url,
        platform: link.platform,
        format_id: 'best',
        title: `${t.platforms[link.platform]} #${idx + 1}`,
      }));
      const batch = await createBatch(payload, authorizedConfirmed, includeThumbnails, {
        qualityLabel: 'Best MP4',
      });
      setActiveBatch(batch);
      setActiveNav('downloads');
      setServerOnline(true);
    } catch (err) {
      setLinkError((err as Error).message || t.errors.download_failed);
    } finally {
      setStartingBatch(false);
    }
  };

  const handleStartReviewedBatch = async () => {
    if (!analyzedItems) return;
    const chosen = analyzedItems.filter(
      (item) => item.supported && selectedUrls[item.url],
    );
    if (chosen.length === 0) return;

    setStartingBatch(true);
    setLinkError(null);
    try {
      const payload: BatchItemInput[] = chosen.map((item) => ({
        url: item.url,
        platform: item.platform,
        format_id: selectedFormats[item.url] || 'best',
        title: item.title,
        thumbnail: item.thumbnail,
      }));
      const batch = await createBatch(payload, authorizedConfirmed, includeThumbnails, {
        batchTitle: chosen[0]?.title,
        batchThumbnail: chosen[0]?.thumbnail,
        qualityLabel: 'MP4',
      });
      setActiveBatch(batch);
      setAnalyzedItems(null);
      setActiveNav('downloads');
      setServerOnline(true);
    } catch (err) {
      setLinkError((err as Error).message || t.errors.download_failed);
    } finally {
      setStartingBatch(false);
    }
  };

  const handleRetryItem = async (itemId: string) => {
    if (!activeBatch) return;
    try {
      const updated = await retryBatchItem(activeBatch.batch_id, itemId);
      setActiveBatch(updated);
    } catch {
      // Keep existing state visible
    }
  };

  const handleCancelItem = async (itemId: string) => {
    if (!activeBatch) return;
    try {
      const updated = await cancelBatchItem(activeBatch.batch_id, itemId);
      setActiveBatch(updated);
    } catch {
      // Keep existing state visible
    }
  };

  const activeDownloadsBadge =
    activeBatch && activeBatch.total_items > 0 ? activeBatch.total_items : 0;

  const catalogPageTitle =
    activeNav === 'ranking'
      ? t.rankingTitle
      : activeNav === 'new'
        ? t.newTitle
        : t.browseTitle;

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof Compass;
    badge?: number;
  }> = [
    { id: 'browse', label: t.navBrowse, icon: Compass },
    { id: 'ranking', label: t.navRanking, icon: BarChart2 },
    { id: 'new', label: t.navNew, icon: Sparkles },
    { id: 'link', label: t.navLink, icon: Link2 },
    { id: 'downloads', label: t.navDownloads, icon: Download, badge: activeDownloadsBadge },
  ];

  return (
    <div className="platform-shell">
      <Header
        t={t}
        lang={lang}
        theme={theme}
        serverOnline={serverOnline}
        searchInput={topbarQuery}
        searching={searching}
        onChangeSearchInput={setTopbarQuery}
        onSubmitSearch={handleTopbarSubmit}
        onLogoClick={() => handleSelectNav('browse')}
        onToggleLang={() => setLang((prev) => (prev === 'km' ? 'en' : 'km'))}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
      />

      <div className="platform-body">
        {/* Desktop / Tablet Sidebar matching photo-1 */}
        <aside className="platform-sidebar" aria-label="Primary navigation">
          <nav className="sidebar-nav">
            {navItems.slice(0, 4).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sidebar-item ${activeNav === item.id ? 'active' : ''}`}
                  onClick={() => handleSelectNav(item.id)}
                >
                  <span className="sidebar-item-left">
                    <Icon size={18} className="sidebar-icon" />
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}

            <div className="sidebar-divider" />

            {navItems.slice(4).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`sidebar-item ${activeNav === item.id ? 'active' : ''}`}
                  onClick={() => handleSelectNav(item.id)}
                >
                  <span className="sidebar-item-left">
                    <Icon size={18} className="sidebar-icon" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge ? <span className="nav-count-badge">{item.badge}</span> : null}
                </button>
              );
            })}
          </nav>

          <div className="sidebar-footer">
            <div>
              <strong>{t.appTitle}</strong>
              <div>Max {maxBatchSize} eps / batch</div>
            </div>
            <div className="theme-switch-pill" role="group" aria-label="Theme">
              <button
                type="button"
                className={`theme-switch-btn ${theme === 'light' ? 'active' : ''}`}
                onClick={() => setTheme('light')}
                aria-label="Light mode"
              >
                <Sun size={14} />
              </button>
              <button
                type="button"
                className={`theme-switch-btn ${theme === 'dark' ? 'active' : ''}`}
                onClick={() => setTheme('dark')}
                aria-label="Dark mode"
              >
                <Moon size={14} />
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content Panel */}
        <main className="platform-content">
          {showInstallBanner && (
            <InstallPwaBanner
              t={t}
              onDismiss={() => {
                setShowInstallBanner(false);
                localStorage.setItem('cvbd_hide_install', '1');
              }}
            />
          )}

          {(activeNav === 'browse' || activeNav === 'ranking' || activeNav === 'new') && (
            <SearchPanel
              t={t}
              pageTitle={catalogPageTitle}
              activeGenre={activeGenre}
              durationFilter={searchDuration}
              searching={searching}
              loadingDetailId={loadingDetailId}
              searchResult={searchResult}
              errorMessage={searchError}
              onSelectGenre={handleSelectGenre}
              onChangeDuration={handleChangeDuration}
              onSelectCard={(item) => void handleOpenPosterDetail(item)}
            />
          )}

          {activeNav === 'link' && (
            <div style={{ maxWidth: 680, width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <h1 className="stage-title">{t.linkTitle}</h1>

              {analyzedItems ? (
                <VideoReviewList
                  t={t}
                  items={analyzedItems}
                  selectedUrls={selectedUrls}
                  selectedFormats={selectedFormats}
                  starting={startingBatch}
                  onToggleSelect={(url, checked) =>
                    setSelectedUrls((prev) => ({ ...prev, [url]: checked }))
                  }
                  onChangeFormat={(url, formatId) =>
                    setSelectedFormats((prev) => ({ ...prev, [url]: formatId }))
                  }
                  onStartBatch={handleStartReviewedBatch}
                  onBack={() => setAnalyzedItems(null)}
                />
              ) : (
                <UrlInputBox
                  t={t}
                  rawText={rawText}
                  maxBatchSize={maxBatchSize}
                  detectedLinks={detectedLinks}
                  truncated={truncated}
                  includeThumbnails={includeThumbnails}
                  authorizedConfirmed={authorizedConfirmed}
                  analyzing={analyzing}
                  startingQuick={startingBatch}
                  errorMessage={linkError}
                  onChangeText={(val) => {
                    setRawText(val);
                    if (linkError) setLinkError(null);
                  }}
                  onPasteClipboard={handlePasteClipboard}
                  onCleanText={() => {
                    if (detectedLinks.length > 0) {
                      setRawText(detectedLinks.map((l) => l.url).join('\n'));
                      setLinkError(null);
                    }
                  }}
                  onClearText={() => {
                    setRawText('');
                    setLinkError(null);
                  }}
                  onToggleIncludeThumbnails={setIncludeThumbnails}
                  onToggleAuthorized={setAuthorizedConfirmed}
                  onAnalyze={handleAnalyze}
                  onQuickDownload={handleQuickDownload}
                />
              )}
            </div>
          )}

          {activeNav === 'downloads' && (
            <div style={{ maxWidth: 720, width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <h1 className="stage-title">{t.downloadsTitle}</h1>

              {activeBatch ? (
                <BatchQueueList
                  t={t}
                  batch={activeBatch}
                  ttlMinutes={ttlMinutes}
                  onRetryItem={handleRetryItem}
                  onCancelItem={handleCancelItem}
                  onNewBatch={() => {
                    setActiveBatch(null);
                    setActiveNav('browse');
                  }}
                />
              ) : (
                <div className="surface-card" style={{ textAlign: 'center', padding: '28px 18px' }}>
                  <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                    {t.emptyDownloads}
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => handleSelectNav('browse')}
                  >
                    <Compass size={16} />
                    <span>{t.goBrowseBtn}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <footer className="footer-notice">
            <div className="footer-notice-title">
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{t.legalTitle}</span>
            </div>
            <div>{t.legalBody}</div>
          </footer>
        </main>
      </div>

      {/* Mobile iPhone Bottom Tab Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-btn ${activeNav === item.id ? 'active' : ''}`}
              onClick={() => handleSelectNav(item.id)}
            >
              <Icon size={20} />
              <span>{item.label}</span>
              {item.badge ? <span className="mobile-nav-badge">{item.badge}</span> : null}
            </button>
          );
        })}
      </nav>

      {/* Photo-2 Modal Overlay when tapping any video card */}
      {activeDetail && (
        <SeriesDetailView
          t={t}
          detail={activeDetail}
          maxBatchSize={maxBatchSize}
          includeThumbnails={includeThumbnails}
          authorizedConfirmed={authorizedConfirmed}
          startingBatch={startingBatch}
          errorMessage={detailError}
          onToggleIncludeThumbnails={setIncludeThumbnails}
          onToggleAuthorized={setAuthorizedConfirmed}
          onClose={() => setActiveDetail(null)}
          onStartDownload={(params) => void handleDownloadFromDetail(params)}
        />
      )}
    </div>
  );
}

export default App;
