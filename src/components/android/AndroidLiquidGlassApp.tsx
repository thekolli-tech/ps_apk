import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import {
  ArrowBigDown,
  ArrowBigUp,
  Award,
  Bell,
  BookOpen,
  ChevronDown,
  Compass,
  FileCheck2,
  FileText,
  Flame,
  Home,
  Info,
  LayoutGrid,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  User as UserIcon,
  Video,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getSafeAvatar } from '../../shared/avatar';
import type { CommunityPost, ViewType } from '../../types';
import { LiquidGlassBottomSheet } from './LiquidGlassBottomSheet';

interface AndroidLiquidGlassAppProps {
  onOpenSearch: () => void;
  onOpenLogin: () => void;
  onOpenProfile: () => void;
  onOpenSupport: (context?: string) => void;
  renderWorkspaceView: (view: ViewType) => React.ReactNode;
}

type AndroidTab = 'FEED' | 'CORRIDORS' | 'WORKSPACE_VIEW';

const TOPIC_CHIPS = [
  'All Topics',
  'General Discussion',
  'Construction',
  'Legal & RERA',
  'Property Investment',
  'Rental Yield',
] as const;

const MICRO_MARKETS = [
  'Hyderabad',
  'Neopolis',
  'Financial District',
  'Tellapur',
  'Kondapur',
  'Kokapet',
  'Gachibowli',
  'Bengaluru',
  'Mumbai',
];

const HYDERABAD_CORRIDOR_PULSE = [
  {
    name: 'Neopolis (Kokapet)',
    avgRate: '₹11,450 / sq.ft',
    growth: '+14.8% YoY',
    demand: 94,
    note: 'HMDA auctioned ultra-luxury high-rise corridor with ORR Exit-1 access.',
  },
  {
    name: 'Financial District',
    avgRate: '₹10,200 / sq.ft',
    growth: '+12.2% YoY',
    demand: 91,
    note: 'IT SEZ absorption driving strong Grade-A residential rental yields.',
  },
  {
    name: 'Tellapur',
    avgRate: '₹7,650 / sq.ft',
    growth: '+13.4% YoY',
    demand: 88,
    note: 'Gated villa & mid-to-premium high-rise expansion near Wipro Circle.',
  },
  {
    name: 'Kondapur',
    avgRate: '₹9,300 / sq.ft',
    growth: '+10.6% YoY',
    demand: 86,
    note: 'Established social infrastructure with steady end-user & resale liquidity.',
  },
];

function triggerHaptic(style: ImpactStyle = ImpactStyle.Light): void {
  Haptics.impact({ style }).catch(() => {});
}

export const AndroidLiquidGlassApp: React.FC<AndroidLiquidGlassAppProps> = ({
  onOpenSearch,
  onOpenLogin,
  onOpenProfile,
  onOpenSupport,
  renderWorkspaceView,
}) => {
  const {
    currentUser,
    isLoggedIn,
    logout,
    communityPosts = [],
    marketTrends = [],
    activeView,
    setActiveView,
    refreshPosts,
    addCommunityReply,
    createCommunityPost,
    upvoteCommunityPost,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<AndroidTab>('FEED');
  const [selectedCity, setSelectedCity] = useState<string>(() => {
    try {
      return localStorage.getItem('ps_selected_city') || 'Hyderabad';
    } catch {
      return 'Hyderabad';
    }
  });
  const [selectedTopic, setSelectedTopic] = useState<string>('All Topics');
  const [voteMap, setVoteMap] = useState<Record<string, 'up' | 'down' | null>>({});

  // Bottom sheets
  const [activePost, setActivePost] = useState<CommunityPost | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [askSheetOpen, setAskSheetOpen] = useState(false);
  const [askTitle, setAskTitle] = useState('');
  const [askTopic, setAskTopic] = useState('General Discussion');
  const [askContent, setAskContent] = useState('');
  const [askSubmitting, setAskSubmitting] = useState(false);
  const [citySheetOpen, setCitySheetOpen] = useState(false);
  const [workspacesSheetOpen, setWorkspacesSheetOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [reraSheetOpen, setReraSheetOpen] = useState(false);
  const [otaReadyVersion, setOtaReadyVersion] = useState<string | null>(null);

  useEffect(() => {
    refreshPosts();
  }, []);

  useEffect(() => {
    const onOtaReady = (e: Event) => {
      const detail = (e as CustomEvent<{ version?: string }>).detail;
      if (detail?.version) {
        setOtaReadyVersion(detail.version);
      }
    };
    window.addEventListener('ps:ota-ready', onOtaReady);
    return () => window.removeEventListener('ps:ota-ready', onOtaReady);
  }, []);

  const filteredPosts = useMemo(() => {
    if (selectedTopic === 'All Topics') return communityPosts;
    const needle = selectedTopic.toLowerCase();
    return communityPosts.filter((post) => {
      const topic = (post.topic || '').toLowerCase();
      const title = (post.title || '').toLowerCase();
      const content = (post.content || '').toLowerCase();
      if (needle === 'general discussion') return true;
      if (needle === 'construction') return topic.includes('construction') || title.includes('construction');
      if (needle === 'legal & rera') return topic.includes('rera') || topic.includes('legal') || title.includes('rera');
      if (needle === 'property investment') return topic.includes('invest') || topic.includes('market') || content.includes('invest');
      if (needle === 'rental yield') return topic.includes('rental') || topic.includes('resale') || content.includes('yield');
      return topic.includes(needle);
    });
  }, [communityPosts, selectedTopic]);

  const syncedActivePost = useMemo(() => {
    if (!activePost) return null;
    return communityPosts.find((p) => p.id === activePost.id) || activePost;
  }, [activePost, communityPosts]);

  const handleVote = async (post: CommunityPost, direction: 'up' | 'down', e: React.MouseEvent) => {
    e.stopPropagation();
    triggerHaptic(ImpactStyle.Light);
    const current = voteMap[post.id] || null;
    const next = current === direction ? null : direction;
    setVoteMap((prev) => ({ ...prev, [post.id]: next }));

    if (direction === 'up') {
      upvoteCommunityPost(post.id);
    } else {
      try {
        await fetch(`/api/community/posts/${post.id}/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction: next ? 'DOWN' : 'CLEAR' }),
        });
      } catch {
        // Local optimistic feedback already applied
      }
    }
  };

  const handleNativeShare = async (post: CommunityPost, e: React.MouseEvent) => {
    e.stopPropagation();
    triggerHaptic(ImpactStyle.Light);
    const shareUrl = `https://psbysrj01.vercel.app/discussions/${post.id}`;
    try {
      await Share.share({
        title: post.title,
        text: `${post.title} — Property Studio`,
        url: shareUrl,
        dialogTitle: 'Share via Property Studio',
      });
    } catch {
      try {
        await navigator.clipboard?.writeText(shareUrl);
        showToast('Discussion link copied to clipboard');
      } catch {
        // User cancelled share sheet
      }
    }
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!syncedActivePost || !replyDraft.trim()) return;
    if (!isLoggedIn) {
      onOpenLogin();
      return;
    }
    triggerHaptic(ImpactStyle.Medium);
    addCommunityReply(syncedActivePost.id, replyDraft.trim());
    setReplyDraft('');
  };

  const handleCreateQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoggedIn) {
      setAskSheetOpen(false);
      onOpenLogin();
      return;
    }
    if (!askTitle.trim() || !askContent.trim()) {
      showToast('Please enter both a question title and details.');
      return;
    }
    setAskSubmitting(true);
    triggerHaptic(ImpactStyle.Medium);
    const res = await createCommunityPost({
      authorName: currentUser.name,
      authorRole: currentUser.role,
      topic: askTopic,
      title: askTitle.trim(),
      content: askContent.trim(),
      postType: 'QUESTION',
    });
    setAskSubmitting(false);
    if (res.success) {
      setAskTitle('');
      setAskContent('');
      setAskSheetOpen(false);
      showToast('Question published to the community feed.');
    } else {
      showToast(res.error || 'Could not submit question.');
    }
  };

  const openWorkspace = (view: ViewType) => {
    triggerHaptic(ImpactStyle.Light);
    setWorkspacesSheetOpen(false);
    setActiveView(view);
    setActiveTab('WORKSPACE_VIEW');
  };

  return (
    <div className="ps-android-mesh-bg min-h-screen w-full relative overflow-x-hidden selection:bg-[#E6CF96]/40">
      {/* Ambient Caustic Light Layer (3 slow-drifting 80dp blurred orbs) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <div
          className="ps-caustic-orb-1 absolute -top-16 -left-16 w-[280px] h-[280px] rounded-full"
          style={{ background: 'rgba(245, 214, 138, 0.55)' }}
        />
        <div
          className="ps-caustic-orb-2 absolute top-[38%] -right-20 w-[300px] h-[300px] rounded-full"
          style={{ background: 'rgba(186, 214, 255, 0.50)' }}
        />
        <div
          className="ps-caustic-orb-3 absolute -bottom-20 left-1/2 -translate-x-1/2 w-[320px] h-[260px] rounded-full"
          style={{ background: 'rgba(232, 222, 255, 0.40)' }}
        />
      </div>

      {/* 1. Floating Top Status & App Bar Pill */}
      <header
        className="sticky top-0 z-30 px-[12px] pb-2"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
      >
        <div className="liquid-glass h-[54px] rounded-full px-3 flex items-center justify-between gap-2">
          {/* Left: Monogram + Hyderabad Micro-market Chip */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setActiveTab('FEED');
                setActiveView('HOME');
              }}
              className="w-9 h-9 rounded-full bg-[#001C38] text-[#F5D68A] flex items-center justify-center font-bold text-xs tracking-wider shrink-0 shadow-sm"
              aria-label="Property Studio Home"
            >
              PS
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setCitySheetOpen(true);
              }}
              className="liquid-glass-gold h-[34px] px-3 rounded-full flex items-center gap-1 text-[12px] font-semibold text-[#0F1523] truncate active:scale-95 transition-transform"
            >
              <MapPin className="w-3.5 h-3.5 text-[#9A7D15] shrink-0" />
              <span className="truncate">{selectedCity}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#475569] shrink-0" />
            </button>
          </div>

          {/* Right: Circular Search, Bell with gold dot, User Avatar */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onOpenSearch();
              }}
              className="w-9 h-9 rounded-full bg-white/70 border border-white/90 flex items-center justify-center text-[#0F1523] active:scale-95 transition-transform"
              aria-label="Search Property Studio"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setNotificationsOpen(true);
              }}
              className="relative w-9 h-9 rounded-full bg-white/70 border border-white/90 flex items-center justify-center text-[#0F1523] active:scale-95 transition-transform"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#B99A24] ring-2 ring-white" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                if (isLoggedIn) {
                  onOpenProfile();
                } else {
                  onOpenLogin();
                }
              }}
              className="w-9 h-9 rounded-full overflow-hidden border border-white shadow-xs active:scale-95 transition-transform bg-[#001C38]/10 flex items-center justify-center"
              aria-label={isLoggedIn ? 'Open Profile' : 'Sign In'}
            >
              {isLoggedIn ? (
                <img
                  src={getSafeAvatar(currentUser.avatar)}
                  alt={currentUser.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <UserIcon className="w-4 h-4 text-[#0F1523]" />
              )}
            </button>
          </div>
        </div>

        {/* OTA Update Ready Pill */}
        {otaReadyVersion && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 mx-auto liquid-glass-gold px-3.5 py-1.5 rounded-full flex items-center gap-1.5 text-[11px] font-semibold text-[#0F1523]"
          >
            <RefreshCw className="w-3 h-3 text-[#9A7D15]" />
            <span>Update v{otaReadyVersion} ready • Tap to reload</span>
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 pb-[104px]">
        {activeTab === 'FEED' && (
          <>
            {/* 2. Horizontal Frosted Topic Chips */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-[12px] py-2">
              {TOPIC_CHIPS.map((topic) => {
                const selected = selectedTopic === topic;
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => {
                      triggerHaptic();
                      setSelectedTopic(topic);
                    }}
                    className={`shrink-0 h-[34px] px-3.5 rounded-full text-[12px] font-semibold transition-all active:scale-95 ${
                      selected
                        ? 'liquid-glass-gold text-[#0F1523]'
                        : 'liquid-glass text-[#475569]'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>

            {/* 3. Floating Discussion & Q&A Cards */}
            <div className="px-[12px] pt-1 flex flex-col gap-[14px]">
              {filteredPosts.length === 0 ? (
                <div className="liquid-glass rounded-[22px] p-6 text-center space-y-2">
                  <Sparkles className="w-6 h-6 text-[#B99A24] mx-auto" />
                  <p className="ps-android-heading text-[17px] font-bold text-[#0F1523]">
                    No discussions in {selectedTopic}
                  </p>
                  <p className="text-[14px] text-[#475569]">
                    Start a thread or switch back to All Topics.
                  </p>
                </div>
              ) : (
                filteredPosts.map((post) => {
                  const userVote = voteMap[post.id] || null;
                  const score = (post.upvotes || 0) + (userVote === 'up' ? 1 : userVote === 'down' ? -1 : 0);
                  const topReply = post.replies?.[0];
                  const isAdvisor =
                    post.authorRole === 'SUPER_ADMIN' ||
                    post.authorRole === 'DEVELOPER' ||
                    post.authorName?.toLowerCase().includes('swamy reddy');

                  return (
                    <motion.article
                      key={post.id}
                      whileTap={{ scale: 0.985 }}
                      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                      onClick={() => {
                        triggerHaptic();
                        setActivePost(post);
                      }}
                      className="liquid-glass rounded-[22px] p-[16px] cursor-pointer"
                    >
                      {/* Author & Badge Row */}
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-7 h-7 rounded-full bg-[#001C38] text-[#F5D68A] flex items-center justify-center text-[11px] font-bold shrink-0">
                            {(post.authorName || 'P').charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12px] font-semibold text-[#0F1523] truncate">
                                {post.authorName || 'Community Member'}
                              </span>
                              {isAdvisor && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FBF5E4] border border-[#E6CF96] text-[10px] font-semibold text-[#8A6D12] shrink-0">
                                  <ShieldCheck className="w-3 h-3" />
                                  Verified Advisor
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span className="ps-android-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/70 border border-white/90 text-[#475569] shrink-0">
                          {post.topic || 'Discussion'}
                        </span>
                      </div>

                      {/* Heading & Body */}
                      <h2 className="ps-android-heading text-[18px] font-bold text-[#0F1523] leading-[1.3] mb-1.5">
                        {post.title}
                      </h2>
                      <p className="text-[14px] leading-[22px] text-[#475569] line-clamp-3">
                        {post.content}
                      </p>

                      {/* Inline Top-Answer Preview Box */}
                      {topReply && (
                        <div className="mt-3 p-3 rounded-[14px] bg-white/65 border border-white/90">
                          <div className="flex items-center gap-1.5 mb-1">
                            <span className="text-[11px] font-bold text-[#0F1523]">
                              {topReply.authorName}
                            </span>
                            {topReply.isVerifiedBuilderReply && (
                              <span className="text-[10px] font-semibold text-[#8A6D12] bg-[#FBF5E4] px-1.5 py-0.5 rounded-full border border-[#E6CF96]">
                                Top Answer
                              </span>
                            )}
                          </div>
                          <p className="text-[13px] leading-[19px] text-[#475569] line-clamp-2">
                            {topReply.content}
                          </p>
                        </div>
                      )}

                      {/* Card Bottom Action Bar (No Repost Button) */}
                      <div className="mt-3.5 pt-2.5 border-t border-white/60 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {/* Unified Vote Pill */}
                          <div
                            className={`h-[34px] rounded-full px-1.5 flex items-center gap-1 border ${
                              userVote === 'up'
                                ? 'liquid-glass-gold'
                                : userVote === 'down'
                                ? 'liquid-glass-slate'
                                : 'bg-white/70 border-white/90'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => handleVote(post, 'up', e)}
                              className={`p-1 rounded-full active:scale-90 transition-transform ${
                                userVote === 'up' ? 'text-[#9A7D15]' : 'text-[#475569]'
                              }`}
                              aria-label="Upvote"
                            >
                              <ArrowBigUp className="w-4 h-4" />
                            </button>
                            <span className="ps-android-mono text-[12px] font-semibold text-[#0F1523] min-w-[20px] text-center">
                              {score}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleVote(post, 'down', e)}
                              className={`p-1 rounded-full active:scale-90 transition-transform ${
                                userVote === 'down' ? 'text-[#2563EB]' : 'text-[#475569]'
                              }`}
                              aria-label="Downvote"
                            >
                              <ArrowBigDown className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Comment Pill */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerHaptic();
                              setActivePost(post);
                            }}
                            className="h-[34px] px-3 rounded-full bg-white/70 border border-white/90 flex items-center gap-1.5 text-[#0F1523] active:scale-95 transition-transform"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-[#475569]" />
                            <span className="ps-android-mono text-[12px] font-semibold">
                              {post.replies?.length || 0}
                            </span>
                          </button>

                          {/* Share Pill (Native Intent.ACTION_SEND via Capacitor Share — No Repost) */}
                          <button
                            type="button"
                            onClick={(e) => handleNativeShare(post, e)}
                            className="h-[34px] px-3 rounded-full bg-white/70 border border-white/90 flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] active:scale-95 transition-transform"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>Share</span>
                          </button>
                        </div>

                        {/* Right Action: Answer -> */}
                        <span className="text-[13px] font-bold text-[#9A7D15] shrink-0">
                          Answer →
                        </span>
                      </div>
                    </motion.article>
                  );
                })
              )}
            </div>
          </>
        )}

        {activeTab === 'CORRIDORS' && (
          <div className="px-[12px] pt-2 space-y-[14px]">
            <div className="liquid-glass rounded-[22px] p-4">
              <div className="flex items-center justify-between mb-1">
                <h2 className="ps-android-heading text-[18px] font-bold text-[#0F1523]">
                  Hyderabad Growth Corridors
                </h2>
                <span className="ps-android-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full liquid-glass-gold text-[#8A6D12]">
                  LIVE PULSE
                </span>
              </div>
              <p className="text-[14px] text-[#475569]">
                Neopolis, Financial District, Tellapur & Kondapur price velocity and buyer demand.
              </p>
            </div>

            {HYDERABAD_CORRIDOR_PULSE.map((c) => (
              <div key={c.name} className="liquid-glass rounded-[22px] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="ps-android-heading text-[17px] font-bold text-[#0F1523]">
                    {c.name}
                  </h3>
                  <span className="ps-android-mono text-[12px] font-semibold text-[#15803D] bg-[#DCFCE7]/80 px-2.5 py-0.5 rounded-full">
                    {c.growth}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="ps-android-mono text-[13px] font-semibold text-[#0F1523]">
                    {c.avgRate}
                  </span>
                  <span className="ps-android-mono text-[12px] font-semibold text-[#9A7D15]">
                    Demand Score {c.demand}/100
                  </span>
                </div>
                <p className="text-[14px] leading-[21px] text-[#475569]">{c.note}</p>
              </div>
            ))}

            {marketTrends.length > 0 && (
              <button
                type="button"
                onClick={() => openWorkspace('MARKET_INSIGHTS')}
                className="w-full liquid-glass-gold h-[48px] rounded-full font-bold text-[14px] text-[#0F1523] flex items-center justify-center gap-2 active:scale-95 transition-transform"
              >
                <TrendingUp className="w-4 h-4 text-[#9A7D15]" />
                <span>Open Full Market Trends & Charts</span>
              </button>
            )}
          </div>
        )}

        {activeTab === 'WORKSPACE_VIEW' && (
          <div className="px-[12px] pt-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setActiveTab('FEED');
              }}
              className="mb-3 liquid-glass h-[36px] px-4 rounded-full text-[12px] font-semibold text-[#0F1523] inline-flex items-center gap-1.5"
            >
              <span>← Back to Feed</span>
            </button>
            <div className="liquid-glass rounded-[22px] p-2 overflow-hidden">
              {renderWorkspaceView(activeView)}
            </div>
          </div>
        )}
      </main>

      {/* 5. Floating Audit & RERA Support Pill */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic();
          setReraSheetOpen(true);
        }}
        className="fixed z-30 right-[16px] liquid-glass-gold h-[36px] px-3.5 rounded-full flex items-center gap-1.5 text-[12px] font-bold text-[#0F1523] active:scale-95 transition-transform"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 86px)' }}
      >
        <FileCheck2 className="w-3.5 h-3.5 text-[#9A7D15]" />
        <span>Audit • RERA Desk</span>
      </button>

      {/* 4. Floating Bottom Glass Navigation Dock (4-Slot Capsule) */}
      <nav
        className="fixed left-0 right-0 bottom-0 z-40 px-[16px] pointer-events-none"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}
        aria-label="Android Bottom Navigation"
      >
        <div className="pointer-events-auto liquid-glass h-[62px] rounded-full px-2 flex items-center justify-around">
          {/* Slot 1: Feed */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('FEED');
            }}
            className="relative flex-1 h-[46px] rounded-full flex flex-col items-center justify-center gap-0.5"
          >
            {activeTab === 'FEED' && (
              <motion.span
                layoutId="android-dock-pill"
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="absolute inset-0 rounded-full liquid-glass-gold"
              />
            )}
            <Flame className={`relative z-10 w-4 h-4 ${activeTab === 'FEED' ? 'text-[#9A7D15]' : 'text-[#475569]'}`} />
            <span className={`relative z-10 text-[11px] font-semibold ${activeTab === 'FEED' ? 'text-[#0F1523]' : 'text-[#475569]'}`}>
              Feed
            </span>
          </button>

          {/* Slot 2: Corridors */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setActiveTab('CORRIDORS');
            }}
            className="relative flex-1 h-[46px] rounded-full flex flex-col items-center justify-center gap-0.5"
          >
            {activeTab === 'CORRIDORS' && (
              <motion.span
                layoutId="android-dock-pill"
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="absolute inset-0 rounded-full liquid-glass-gold"
              />
            )}
            <Compass className={`relative z-10 w-4 h-4 ${activeTab === 'CORRIDORS' ? 'text-[#9A7D15]' : 'text-[#475569]'}`} />
            <span className={`relative z-10 text-[11px] font-semibold ${activeTab === 'CORRIDORS' ? 'text-[#0F1523]' : 'text-[#475569]'}`}>
              Corridors
            </span>
          </button>

          {/* Slot 3: + Ask (Elevated Champagne-Gold Glass Pill) */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(ImpactStyle.Medium);
              setAskSheetOpen(true);
            }}
            className="mx-1 h-[44px] px-4 rounded-full liquid-glass-gold flex items-center justify-center gap-1 text-[#0F1523] font-bold text-[13px] active:scale-95 transition-transform shrink-0"
          >
            <Plus className="w-4 h-4 text-[#9A7D15]" />
            <span>Ask</span>
          </button>

          {/* Slot 4: Workspaces */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic();
              setWorkspacesSheetOpen(true);
            }}
            className="relative flex-1 h-[46px] rounded-full flex flex-col items-center justify-center gap-0.5"
          >
            {activeTab === 'WORKSPACE_VIEW' && (
              <motion.span
                layoutId="android-dock-pill"
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="absolute inset-0 rounded-full liquid-glass-gold"
              />
            )}
            <LayoutGrid className={`relative z-10 w-4 h-4 ${activeTab === 'WORKSPACE_VIEW' ? 'text-[#9A7D15]' : 'text-[#475569]'}`} />
            <span className={`relative z-10 text-[11px] font-semibold ${activeTab === 'WORKSPACE_VIEW' ? 'text-[#0F1523]' : 'text-[#475569]'}`}>
              Workspaces
            </span>
          </button>
        </div>
      </nav>

      {/* ==================== NATIVE LIQUID GLASS BOTTOM SHEETS ==================== */}

      {/* Question / Discussion Thread Sheet */}
      <LiquidGlassBottomSheet
        isOpen={Boolean(syncedActivePost)}
        onClose={() => setActivePost(null)}
        title={syncedActivePost?.title}
        subtitle={
          syncedActivePost
            ? `${syncedActivePost.authorName} • ${syncedActivePost.topic || 'Discussion'}`
            : undefined
        }
        footer={
          <form onSubmit={handleSendReply} className="flex items-center gap-2">
            <input
              type="text"
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              placeholder={isLoggedIn ? 'Write a helpful answer...' : 'Sign in to reply...'}
              className="flex-1 h-[42px] px-4 rounded-full bg-white/85 border border-[#E6CF96]/70 text-[14px] text-[#0F1523] placeholder:text-[#475569] focus:outline-none"
            />
            <button
              type="submit"
              className="h-[42px] px-4 rounded-full liquid-glass-gold text-[#0F1523] font-bold text-[13px] flex items-center gap-1.5 shrink-0"
            >
              <Send className="w-3.5 h-3.5 text-[#9A7D15]" />
              <span>Send</span>
            </button>
          </form>
        }
      >
        {syncedActivePost && (
          <>
            <p className="text-[14px] leading-[22px] text-[#0F1523]">
              {syncedActivePost.content}
            </p>
            <div className="pt-2 space-y-2.5">
              <div className="ps-android-mono text-[11px] font-semibold text-[#475569] uppercase">
                Answers ({syncedActivePost.replies?.length || 0})
              </div>
              {(syncedActivePost.replies || []).length === 0 ? (
                <p className="text-[13px] text-[#475569] italic">
                  No answers yet. Be the first advisor or member to respond.
                </p>
              ) : (
                syncedActivePost.replies.map((reply) => (
                  <div
                    key={reply.id}
                    className="p-3.5 rounded-[18px] bg-white/75 border border-white/90 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-[#0F1523]">
                        {reply.authorName}
                      </span>
                      {reply.isVerifiedBuilderReply && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#FBF5E4] border border-[#E6CF96] text-[#8A6D12]">
                          Verified Advisor
                        </span>
                      )}
                    </div>
                    <p className="text-[14px] leading-[21px] text-[#475569]">{reply.content}</p>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </LiquidGlassBottomSheet>

      {/* + Ask Question Sheet */}
      <LiquidGlassBottomSheet
        isOpen={askSheetOpen}
        onClose={() => setAskSheetOpen(false)}
        title="Ask the Property Studio Community"
        subtitle="Get RERA, construction, or micro-market guidance"
      >
        <form onSubmit={handleCreateQuestion} className="space-y-3">
          <div>
            <label className="block text-[12px] font-semibold text-[#475569] mb-1">
              Topic
            </label>
            <select
              value={askTopic}
              onChange={(e) => setAskTopic(e.target.value)}
              className="w-full h-[42px] px-3.5 rounded-[14px] bg-white/85 border border-white text-[14px] text-[#0F1523]"
            >
              {TOPIC_CHIPS.filter((t) => t !== 'All Topics').map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#475569] mb-1">
              Question Title
            </label>
            <input
              type="text"
              value={askTitle}
              onChange={(e) => setAskTitle(e.target.value)}
              placeholder="e.g., RERA completion check for Tellapur Phase 2?"
              className="w-full h-[42px] px-3.5 rounded-[14px] bg-white/85 border border-white text-[14px] text-[#0F1523]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#475569] mb-1">
              Details
            </label>
            <textarea
              rows={4}
              value={askContent}
              onChange={(e) => setAskContent(e.target.value)}
              placeholder="Share project name, corridor, or specific legal/investment context..."
              className="w-full p-3.5 rounded-[14px] bg-white/85 border border-white text-[14px] text-[#0F1523]"
            />
          </div>
          <button
            type="submit"
            disabled={askSubmitting}
            className="w-full h-[46px] rounded-full liquid-glass-gold font-bold text-[14px] text-[#0F1523]"
          >
            {askSubmitting ? 'Publishing...' : 'Publish Question'}
          </button>
        </form>
      </LiquidGlassBottomSheet>

      {/* Micro-Market Selector Sheet */}
      <LiquidGlassBottomSheet
        isOpen={citySheetOpen}
        onClose={() => setCitySheetOpen(false)}
        title="Select Micro-Market"
        subtitle="Tailor Property Studio corridors & discussions"
      >
        <div className="grid grid-cols-2 gap-2.5">
          {MICRO_MARKETS.map((city) => {
            const active = selectedCity === city;
            return (
              <button
                key={city}
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setSelectedCity(city);
                  try {
                    localStorage.setItem('ps_selected_city', city);
                  } catch {}
                  setCitySheetOpen(false);
                }}
                className={`h-[44px] px-3.5 rounded-[16px] text-[13px] font-semibold flex items-center justify-between ${
                  active ? 'liquid-glass-gold text-[#0F1523]' : 'bg-white/75 border border-white text-[#475569]'
                }`}
              >
                <span className="truncate">{city}</span>
                {active && <span className="w-2 h-2 rounded-full bg-[#B99A24]" />}
              </button>
            );
          })}
        </div>
      </LiquidGlassBottomSheet>

      {/* Workspaces Sheet — Exact Website FEEDS & STUDIO Navigation */}
      <LiquidGlassBottomSheet
        isOpen={workspacesSheetOpen}
        onClose={() => setWorkspacesSheetOpen(false)}
        title="Workspaces"
        subtitle={isLoggedIn ? `${currentUser.name} (${currentUser.role})` : 'Property Studio Navigation'}
      >
        <div className="space-y-4">
          {/* FEEDS */}
          <div className="space-y-1.5">
            <div className="ps-android-mono text-[11px] font-bold tracking-widest text-[#9A7D15] uppercase px-1">
              FEEDS
            </div>
            <div className="space-y-1.5">
              {[
                { label: 'Home', view: 'HOME' as ViewType, icon: Home },
                { label: 'Media & Podcast', view: 'MEDIA' as ViewType, icon: Video },
                { label: 'Market Trends & Insights', view: 'MARKET_INSIGHTS' as ViewType, icon: TrendingUp },
                { label: 'Review & Rating', view: 'REVIEWS' as ViewType, icon: Star },
                { label: 'Community Q&A', view: 'COMMUNITY' as ViewType, icon: MessageSquare },
                { label: 'Live & Latest', view: 'CONFERENCE' as ViewType, icon: Radio, isLive: true },
                { label: 'Property Requirement', view: 'REQUIREMENT' as ViewType, icon: FileText },
              ].map((item) => {
                const Icon = item.icon;
                const isActive =
                  (item.view === 'HOME' && activeTab === 'FEED') ||
                  (activeTab === 'WORKSPACE_VIEW' && activeView === item.view);
                return (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => {
                      triggerHaptic(ImpactStyle.Light);
                      setWorkspacesSheetOpen(false);
                      if (item.view === 'HOME') {
                        setActiveView('HOME');
                        setActiveTab('FEED');
                      } else {
                        openWorkspace(item.view);
                      }
                    }}
                    className={`w-full h-[46px] px-3.5 rounded-[16px] flex items-center justify-between text-[14px] font-semibold transition-transform active:scale-98 ${
                      isActive
                        ? 'liquid-glass-gold text-[#0F1523]'
                        : 'bg-white/75 border border-white text-[#475569]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#9A7D15]' : 'text-[#475569]'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.isLive && (
                      <span className="ps-android-mono inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100/90 text-rose-600 text-[10px] font-bold shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        LIVE
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-white/70" />

          {/* STUDIO */}
          <div className="space-y-1.5">
            <div className="ps-android-mono text-[11px] font-bold tracking-widest text-[#9A7D15] uppercase px-1">
              STUDIO
            </div>
            <div className="space-y-1.5">
              {[
                { label: 'Contact & Connect', view: 'CONTACT' as ViewType, icon: Mail },
                { label: 'Programs', view: 'PROGRAMS' as ViewType, icon: BookOpen },
                { label: 'PS Testimonials', view: 'TESTIMONIALS' as ViewType, icon: Award },
                { label: 'About Us', view: 'ABOUT' as ViewType, icon: Info },
              ].map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === 'WORKSPACE_VIEW' && activeView === item.view;
                return (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => openWorkspace(item.view)}
                    className={`w-full h-[46px] px-3.5 rounded-[16px] flex items-center gap-3 text-[14px] font-semibold transition-transform active:scale-98 ${
                      isActive
                        ? 'liquid-glass-gold text-[#0F1523]'
                        : 'bg-white/75 border border-white text-[#475569]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#9A7D15]' : 'text-[#475569]'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="pt-2 flex flex-col gap-2">
          {isLoggedIn ? (
            <>
              <button
                type="button"
                onClick={() => openWorkspace('DASHBOARD')}
                className="w-full h-[44px] rounded-full liquid-glass-gold font-bold text-[13px] text-[#0F1523]"
              >
                Open Member Dashboard
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setWorkspacesSheetOpen(false);
                  logout();
                }}
                className="w-full h-[42px] rounded-full bg-white/75 border border-white text-[13px] font-semibold text-[#DC2626] flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setWorkspacesSheetOpen(false);
                onOpenLogin();
              }}
              className="w-full h-[46px] rounded-full liquid-glass-gold font-bold text-[14px] text-[#0F1523] flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4 text-[#9A7D15]" />
              <span>Sign In / Register</span>
            </button>
          )}
        </div>
      </LiquidGlassBottomSheet>

      {/* Audit & RERA Support Desk Sheet */}
      <LiquidGlassBottomSheet
        isOpen={reraSheetOpen}
        onClose={() => setReraSheetOpen(false)}
        title="Audit • RERA Support Desk"
        subtitle="Direct advisory & compliance verification"
      >
        <p className="text-[14px] leading-[22px] text-[#475569]">
          Request a RERA registration check, title & UDS audit, or connect with Property Studio Secretariat.
        </p>
        <button
          type="button"
          onClick={() => {
            triggerHaptic();
            setReraSheetOpen(false);
            onOpenSupport('Android Audit & RERA Desk');
          }}
          className="w-full h-[46px] rounded-full liquid-glass-gold font-bold text-[14px] text-[#0F1523]"
        >
          Open Support & Audit Desk
        </button>
      </LiquidGlassBottomSheet>

      {/* Notifications Sheet */}
      <LiquidGlassBottomSheet
        isOpen={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        title="Notifications"
        subtitle="Real-time Property Studio updates"
      >
        <div className="p-4 rounded-[18px] bg-white/75 border border-white text-[13px] text-[#475569]">
          You are connected to Property Studio live community & corridor updates.
        </div>
      </LiquidGlassBottomSheet>
    </div>
  );
};
