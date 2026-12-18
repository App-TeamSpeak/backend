import type { Timestamp } from 'firebase-admin/firestore';

export interface UserDocument {
  uid: string;
  nombre: string;
  apellido: string;
  email: string;
  username: string;
  avatarUrl: string | null;
  usernameKey: string;
  profileStatus: 'complete';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UsernameDocument {
  usernameKey: string;
  uid: string;
}

export interface RoomDocument {
  roomId: string;
  roomCode?: string;
  ownerId: string;
  name: string;
  createdAt: Timestamp;
  lastActivityAt?: Timestamp;
}

export interface RoomPresenceDocument {
  uid: string;
  roomId: string;
  updatedAt: Timestamp;
}

export interface MemberDocument {
  uid: string;
  roomId: string;
  role: 'host' | 'member';
  joinedAt: Timestamp;
}

export interface MessageDocument {
  messageId: string;
  roomId: string;
  senderId: string | null;
  authorDeleted?: boolean;
  text: string;
  createdAt: Timestamp;
}


// The document ID is the authenticated UID; no credentials or profile copies.
export interface AccountDeletionDocument {
  status: 'pending' | 'completed' | 'blocked';
  phase: 'cleanup' | 'auth' | 'firestore' | 'done';
  usernameKeys: string[];
  requestedAt: Timestamp;
  updatedAt: Timestamp;
  completedAt?: Timestamp;
  attempts: number;
  nextAttemptAt?: Timestamp;
  lastErrorCode?: string;
  statusTokenHash?: string;
  leaseOwner?: string;
  leaseExpiresAt?: Timestamp;
}
