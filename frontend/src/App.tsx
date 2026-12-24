import { useEffect, useMemo, useState } from 'react';
import { Link2, Search, ShieldCheck } from 'lucide-react';
import { BatchQueueList } from './components/BatchQueueList';
import { Header } from './components/Header';
import { InstallPwaBanner } from './components/InstallPwaBanner';
import { SearchPanel } from './components/SearchPanel';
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

type AppStep = 'input' | 'detail' | 'review' | 'queue';
type InputMode = 'paste' | 'search';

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

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('cvbd_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [showInstallBanner, setShowInstallBanner] = useState<boolean>(() => {
    return !isStandalonePwa() && localStorage.getItem('cvbd_hide_install') !== '1';
  });

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);

  const [step, setStep] = useState<AppStep>('input');
  const [inputMode, setInputMode] = useState<InputMode>('paste');

  const [rawText, setRawText] = useState<string>('');
  const [includeThumbnails, setIncludeThumbnails] = useState<boolean>(true);
  const [authorizedConfirmed, setAuthorizedConfirmed] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOrder, setSearchOrder] = useState<SearchOrder>('totalrank');
  const [searchDuration, setSearchDuration] = useState<number>(0);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<SeriesDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [startingBatch, setStartingBatch] = useState<boolean>(false);
  const [analyzedItems, setAnalyzedItems] = useState<AnalyzedVideo[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Record<string, boolean>>({});
  const [selectedFormats, setSelectedFormats] = useState<Record<string, string>>({});

  const [activeBatch, setActiveBatch] = useState<BatchJobState | null>(null);

  const t = useMemo(() => getDictionary(lang), [lang]);
  const maxBatchSize = health?.max_batch_size ?? 10;
  const ttlMinutes = health?.file_ttl_minutes ?? 30;

  const { links: detectedLinks, truncated } = useMemo(
    () => extractLinksPreview(rawText, maxBatchSize),
    [rawText, maxBatchSize],
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cvbd_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('cvbd_lang', lang);
  }, [lang]);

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
    return () => {
      mounted = false;
    };
  }, []);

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

  const handlePasteClipboard = async () => {
    setErrorMessage(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${clip}` : clip));
      }
    } catch {
      setErrorMessage(t.clipboardDenied);
    }
  };

  const handleCleanText = () => {
    if (detectedLinks.length === 0) return;
    setRawText(detectedLinks.map((l) => l.url).join('\n'));
    setErrorMessage(null);
  };

  const runSearchRequest = async (
    q: string,
    orderVal: SearchOrder,
    durVal: number,
  ) => {
    setSearchError(null);
    const trimmed = q.trim();
    if (!trimmed) {
      setSearchError(t.emptySearchError);
      return;
    }

    setSearching(true);
    try {
      const res = await searchVideos(trimmed, {
        order: orderVal,
        duration: durVal,
        limit: 16,
      });
      setSearchResult(res);
      setServerOnline(true);
    } catch (err) {
      setSearchError((err as Error).message || t.errors.download_failed);
    } finally {
      setSearching(false);
    }
  };

  const handleChangeOrder = (nextOrder: SearchOrder) => {
    setSearchOrder(nextOrder);
    if (searchQuery.trim() && searchResult) {
      void runSearchRequest(searchQuery, nextOrder, searchDuration);
    }
  };

  const handleChangeDuration = (nextDuration: number) => {
    setSearchDuration(nextDuration);
    if (searchQuery.trim() && searchResult) {
      void runSearchRequest(searchQuery, searchOrder, nextDuration);
    }
  };

  const handleOpenPosterDetail = async (item: SearchResultItem) => {
    setSearchError(null);
    setDetailError(null);
    setLoadingDetailId(item.id);
    try {
      const detail = await getSeriesDetail(item.url, item.tags);
      setActiveDetail(detail);
      setStep('detail');
      setServerOnline(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSearchError((err as Error).message || t.errors.download_failed);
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
      setStep('queue');
      setServerOnline(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setDetailError((err as Error).message || t.errors.download_failed);
    } finally {
      setStartingBatch(false);
    }
  };

  const handleAnalyze = async () => {
    setErrorMessage(null);
    if (detectedLinks.length === 0) {
      setErrorMessage(t.noLinksError);
      return;
    }
    if (!authorizedConfirmed) {
      setErrorMessage(t.confirmAuthError);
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
      setStep('review');
      setServerOnline(true);
    } catch (err) {
      setErrorMessage((err as Error).message || t.errors.download_failed);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleQuickDownload = async () => {
    setErrorMessage(null);
    if (detectedLinks.length === 0) {
      setErrorMessage(t.noLinksError);
      return;
    }
    if (!authorizedConfirmed) {
      setErrorMessage(t.confirmAuthError);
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
      setStep('queue');
      setServerOnline(true);
    } catch (err) {
      setErrorMessage((err as Error).message || t.errors.download_failed);
    } finally {
      setStartingBatch(false);
    }
  };

  const handleStartReviewedBatch = async () => {
    const chosen = analyzedItems.filter(
      (item) => item.supported && selectedUrls[item.url],
    );
    if (chosen.length === 0) return;

    setStartingBatch(true);
    setErrorMessage(null);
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
      setStep('queue');
      setServerOnline(true);
    } catch (err) {
      setErrorMessage((err as Error).message || t.errors.download_failed);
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

  const handleDismissInstall = () => {
    setShowInstallBanner(false);
    localStorage.setItem('cvbd_hide_install', '1');
  };

  return (
    <div>
      <Header
        t={t}
        lang={lang}
        theme={theme}
        serverOnline={serverOnline}
        onToggleLang={() => setLang((prev) => (prev === 'km' ? 'en' : 'km'))}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
      />

      <main className="app-main">
        {showInstallBanner && (
          <InstallPwaBanner t={t} onDismiss={handleDismissInstall} />
        )}

        <section className="hero-section">
          <h1 className="hero-title">{t.heroHeadline}</h1>
          <p className="hero-desc">{t.heroDescription}</p>
          <div className="platform-row" aria-label="Supported sources">
            <span className="platform-chip">Bilibili</span>
            <span className="platform-chip">Douyin</span>
            <span className="platform-chip">Xiaohongshu</span>
            <span className="platform-chip">Kuaishou</span>
            <span className="platform-chip">Direct MP4 / M3U8</span>
          </div>
        </section>

        {step === 'input' && (
          <>
            <div className="mode-tabs" role="tablist" aria-label="Input mode">
              <button
                id="tab-mode-paste"
                type="button"
                role="tab"
                aria-selected={inputMode === 'paste'}
                className={`mode-tab-btn ${inputMode === 'paste' ? 'active' : ''}`}
                onClick={() => setInputMode('paste')}
              >
                <Link2 size={16} />
                <span>{t.tabPaste}</span>
              </button>
              <button
                id="tab-mode-search"
                type="button"
                role="tab"
                aria-selected={inputMode === 'search'}
                className={`mode-tab-btn ${inputMode === 'search' ? 'active' : ''}`}
                onClick={() => setInputMode('search')}
              >
                <Search size={16} />
                <span>{t.tabSearch}</span>
              </button>
            </div>

            {inputMode === 'paste' ? (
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
                errorMessage={errorMessage}
                onChangeText={(val) => {
                  setRawText(val);
                  if (errorMessage) setErrorMessage(null);
                }}
                onPasteClipboard={handlePasteClipboard}
                onCleanText={handleCleanText}
                onClearText={() => {
                  setRawText('');
                  setErrorMessage(null);
                }}
                onToggleIncludeThumbnails={setIncludeThumbnails}
                onToggleAuthorized={setAuthorizedConfirmed}
                onAnalyze={handleAnalyze}
                onQuickDownload={handleQuickDownload}
              />
            ) : (
              <SearchPanel
                t={t}
                query={searchQuery}
                order={searchOrder}
                durationFilter={searchDuration}
                searching={searching}
                loadingDetailId={loadingDetailId}
                searchResult={searchResult}
                errorMessage={searchError}
                onChangeQuery={(val) => {
                  setSearchQuery(val);
                  if (searchError) setSearchError(null);
                }}
                onChangeOrder={handleChangeOrder}
                onChangeDuration={handleChangeDuration}
                onSearch={() =>
                  void runSearchRequest(searchQuery, searchOrder, searchDuration)
                }
                onSelectCard={(item) => void handleOpenPosterDetail(item)}
              />
            )}
          </>
        )}

        {step === 'detail' && activeDetail && (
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
            onBack={() => {
              setStep('input');
              setInputMode('search');
            }}
            onStartDownload={(params) => void handleDownloadFromDetail(params)}
          />
        )}

        {step === 'review' && (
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
            onBack={() => setStep('input')}
          />
        )}

        {step === 'queue' && activeBatch && (
          <BatchQueueList
            t={t}
            batch={activeBatch}
            ttlMinutes={ttlMinutes}
            onRetryItem={handleRetryItem}
            onCancelItem={handleCancelItem}
            onNewBatch={() => {
              setActiveBatch(null);
              setAnalyzedItems([]);
              setRawText('');
              setErrorMessage(null);
              setSearchError(null);
              setDetailError(null);
              setStep('input');
            }}
          />
        )}

        <footer className="footer-notice">
          <div className="footer-notice-title">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{t.legalTitle}</span>
          </div>
          <div>{t.legalBody}</div>
        </footer>
      </main>
    </div>
  );
}

export default App;
