// What the API sends to the app. Times are milliseconds since 1970.

export type Category = 'Art' | 'Culture' | 'Lifestyle' | 'Music' | 'Outdoors' | 'Science' | 'Sport' | 'Tech';
export type Language = 'en-US' | 'en-GB' | 'es' | 'fr' | 'hi' | 'ne';

/** `hobby` is the hobby's number in the matching model. A tag somebody typed has none, and is not used for matching. */
export interface Interest { id: string; name: string; category?: Category; hobby?: number }
export interface Badge { id: string; name: string; icon: string; description: string }
export type Link = 'none' | 'asked' | 'asks' | 'friends';

export interface User {
  id: string; username: string; name: string; avatar: string; bio: string; location: string;
  interests: Interest[];
  isOnline: boolean; isVerified: boolean; isSample: boolean;
  points: number; level: number; badges: Badge[]; joined: number;
  /** How the viewer is connected to this person: asked = the viewer sent a request, asks = this person did. */
  link: Link;
  /** 80 means more alike than 80% of random pairs of people in the survey. */
  matchScore?: number;
  /** Hobbies and tags both people have. */
  shared: string[];
}
export interface Settings { showActivity: boolean; inDiscover: boolean; sound: boolean; muted: NoteType[] }
export interface Me extends User {
  coins: number; coinsToday: boolean; language: Language; circles: string[]; savedPostIds: string[]; settings: Settings;
  isAdmin: boolean; verificationStatus: 'none' | 'pending' | 'verified'; isNew: boolean;
}
/** The short form used next to posts, comments and messages. */
export interface Author { id: string; name: string; avatar: string; isVerified: boolean; isSample: boolean }

export interface Comment { id: string; author: Author; text: string; at: number }
export interface Poll { id: string; question: string; options: { id: string; text: string; votes: number }[]; totalVotes: number; myVote: string | null }
export interface Post {
  id: string; author: Author; content: string; image?: string; circle: string; at: number;
  likes: number; liked: boolean; comments: Comment[]; poll?: Poll; isBoosted: boolean;
}
export interface Story { id: string; author: Author; image: string; at: number; isSeen: boolean }
export interface Event {
  id: string; title: string; start: number; location: string; image: string; category: string; description: string;
  host: Author; attendees: number; joined: boolean; weekly: boolean;
}
export interface Message { id: string; from: string; to: string; text: string; at: number; seen: boolean; auto?: boolean }
export interface Chat { user: User; unread: number; messages: Message[] }
export type NoteType = 'like' | 'comment' | 'connect' | 'gift' | 'event' | 'system';
export interface Note { id: string; type: NoteType; from?: Author; text: string; at: number; read: boolean; link?: string }
export interface Circle { name: string; about: string; members: number; online: number; joined: boolean; topics: { tag: string; posts: number }[] }
export interface Suggestion { interest: Interest; because?: string }
export interface Stats { interests: { name: Category; value: number }[]; days: { day: string; actions: number }[]; newFriends: number; eventsJoined: number; posts: number }

export interface Report { id: string; kind: 'post' | 'user' | 'comment'; about: string; author?: Author; reason: string; more: string; by: Author; at: number; status: 'pending' | 'resolved' | 'dismissed' }
export interface PlatformSettings { maintenance: boolean; registration: boolean; pictures: boolean }
export interface AdminUser extends User { isAdmin: boolean; suspended: boolean; warnings: number }
export interface Overview { users: AdminUser[]; reports: Report[]; verifications: { user: Author; note: string; at: number }[]; settings: PlatformSettings; activeToday: number }
export interface Status {
  settings: PlatformSettings; people: number; samples: number;
  /** The Turnstile site key, when signing up needs a check that a person is there. */
  check?: string;
}
export interface SearchResults { users: User[]; events: Event[]; circles: string[] }

/** Sent to open pages when something happens. */
export type Live =
  | { type: 'message'; message: Message }
  | { type: 'typing'; from: string }
  | { type: 'seen'; by: string }
  | { type: 'note'; note: Note }
  | { type: 'here'; id: string; here: boolean }
  | { type: 'changed'; what: 'feed' | 'events' | 'people' | 'me' | 'chats' }
  | { type: 'ready' }
  | { type: 'signed-out' };
