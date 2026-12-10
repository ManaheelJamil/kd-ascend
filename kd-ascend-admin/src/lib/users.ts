import {
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, getSecondaryAuth, storage } from './firebase';
import { firestoreFileUrl, isFirestoreFile, saveFileToFirestore } from './fileStore';
import { resubmitLabels } from './resubmit';
import { ID_DOCS, SIDE_LABEL } from './types';
import { deleteUserAccount, emailUser, pushEvent, type EmailEvent } from './emailNotify';
import type { AccountStatus, IdDocKind, IdDocSide, IdentityDocuments, Payout, PersonalInfo, StoredFile, UserDoc } from './types';

const usersCol = collection(db, 'users');
const userRef = (uid: string) => doc(db, 'users', uid);
const adminId = () => auth.currentUser?.email ?? auth.currentUser?.uid ?? 'admin';

/** Emails the user about an admin decision; the result shows as a toast. */
function notify(uid: string, event: Exclude<EmailEvent, 'bookingConfirmed' | 'bookingNotConfirmed'>, reason?: string) {
  void emailUser(uid, event, reason ? { reason } : {});
}

/** Live list of every user document. */
export function subscribeUsers(onData: (users: UserDoc[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    usersCol,
    (snap) => onData(snap.docs.map((d) => ({ ...(d.data() as UserDoc), uid: d.id }))),
    onError,
  );
}

/** Live single user. Calls onData(null) when the document doesn't exist. */
export function subscribeUser(uid: string, onData: (user: UserDoc | null) => void, onError: (e: Error) => void) {
  return onSnapshot(
    userRef(uid),
    (snap) => onData(snap.exists() ? ({ ...(snap.data() as UserDoc), uid: snap.id }) : null),
    onError,
  );
}

const adminsCol = collection(db, 'admins');

/** Emails listed on admin accounts — hide list actions for matching user rows. */
export function subscribeAdminEmails(
  onData: (emails: Set<string>) => void,
  onError?: (e: Error) => void,
): Unsubscribe {
  return onSnapshot(
    adminsCol,
    (snap) => {
      const emails = new Set<string>();
      for (const d of snap.docs) {
        const email = (d.data().email as string | undefined)?.trim().toLowerCase();
        if (email) emails.add(email);
      }
      onData(emails);
    },
    (e) => onError?.(e as Error),
  );
}

export function isAdminEmailUser(user: UserDoc, adminEmails: Set<string>): boolean {
  const email = user.email?.trim().toLowerCase();
  return !!email && adminEmails.has(email);
}

export function payoutMethodLabel(payout?: Payout | null): string {
  if (!payout) return 'Bank Transfer';
  return payout.method === 'paynow' ? 'PayNow' : 'Bank Transfer';
}

/** For auto-created payout rows when a job closes. */
export async function getUserPayoutMethodLabel(userUid: string): Promise<string> {
  if (!userUid) return 'Bank Transfer';
  const snap = await getDoc(userRef(userUid));
  if (!snap.exists()) return 'Bank Transfer';
  return payoutMethodLabel((snap.data() as UserDoc).payout);
}

/** Deletes the member's profile and their app login (so the email can be used to sign up again). */
export async function deleteUser(uid: string): Promise<void> {
  await deleteUserAccount(uid);
}

export const approveUser = async (uid: string) => {
  await updateDoc(userRef(uid), {
    status: 'approved',
    approvedAt: serverTimestamp(),
    approvedBy: adminId(),
    rejectionReason: deleteField(),
    // A blocked / rejected user who resubmitted and is now approved: clear the old decision.
    blacklistReason: deleteField(),
    blacklistedAt: deleteField(),
    blacklistedBy: deleteField(),
    resubmitFields: deleteField(),
    resubmittedFrom: deleteField(),
    updatedAt: serverTimestamp(),
  });
  notify(uid, 'approved');
};

/** Reason text for the email, plus the fields the user should fix. */
const withFields = (reason: string, fields: string[]) =>
  fields.length ? `${reason.trim()} — Please update in the app (tap Resubmit): ${resubmitLabels(fields)}.` : reason.trim();

/** fields = what the user may change when resubmitting (none = no Resubmit button). */
export const rejectUser = async (uid: string, reason: string, fields: string[] = []) => {
  await updateDoc(userRef(uid), {
    status: 'rejected',
    rejectedAt: serverTimestamp(),
    rejectedBy: adminId(),
    rejectionReason: reason.trim(),
    resubmitFields: fields.length ? fields : deleteField(),
    resubmittedFrom: deleteField(),
    updatedAt: serverTimestamp(),
  });
  notify(uid, 'rejected', withFields(reason, fields));
};

export const blacklistUser = async (uid: string, reason: string, fields: string[] = []) => {
  await updateDoc(userRef(uid), {
    status: 'blacklisted',
    blacklistedAt: serverTimestamp(),
    blacklistedBy: adminId(),
    blacklistReason: reason.trim(),
    resubmitFields: fields.length ? fields : deleteField(),
    resubmittedFrom: deleteField(),
    updatedAt: serverTimestamp(),
  });
  notify(uid, 'blacklisted', withFields(reason, fields));
};

/** "They will be able to access the platform again" → back to an approved account. */
/** Quick status change from the users table (reject/blacklist use a generic admin note). */
export async function setUserAccountStatus(uid: string, status: AccountStatus): Promise<void> {
  if (status === 'approved') {
    await approveUser(uid);
    return;
  }
  if (status === 'rejected') {
    await rejectUser(uid, 'Status updated by admin.');
    return;
  }
  if (status === 'blacklisted') {
    await blacklistUser(uid, 'Status updated by admin.');
    return;
  }
  await updateDoc(userRef(uid), { status, updatedAt: serverTimestamp() });
}

export const removeFromBlacklist = async (uid: string) => {
  await updateDoc(userRef(uid), {
    status: 'approved',
    approvedAt: serverTimestamp(),
    approvedBy: adminId(),
    blacklistReason: deleteField(),
    blacklistedAt: deleteField(),
    blacklistedBy: deleteField(),
    resubmitFields: deleteField(),
    resubmittedFrom: deleteField(),
    updatedAt: serverTimestamp(),
  });
  notify(uid, 'restored');
};

export const updateContact = (uid: string, data: { phone: string; address: string; fullName: string }, user: UserDoc) =>
  updateDoc(userRef(uid), {
    phone: data.phone,
    profile: { ...emptyProfile(), ...(user.profile ?? {}), fullName: data.fullName, address: data.address },
    updatedAt: serverTimestamp(),
  });

export const updatePersonal = (uid: string, data: Partial<PersonalInfo>, user: UserDoc) =>
  updateDoc(userRef(uid), {
    profile: { ...emptyProfile(), ...(user.profile ?? {}), ...data },
    updatedAt: serverTimestamp(),
  });

export const updatePayout = (uid: string, payout: Payout) =>
  updateDoc(userRef(uid), { payout, updatedAt: serverTimestamp() });

/** Marks one of the user's documents as verified / rejected. */
async function writeDocumentStatus(user: UserDoc, which: DocumentRef, status: 'verified' | 'rejected') {
  if (which.kind === 'idSide') {
    const pair = user.identityDocuments?.[which.doc];
    if (!pair) return;
    const file = pair[which.side];
    const identityDocuments = { ...user.identityDocuments, [which.doc]: { ...pair, [which.side]: { ...file, status } } };
    // The old single field holds the first front side: keep its status in step.
    const samePrimary = user.identityDocument && user.identityDocument.path === file.path;
    return updateDoc(userRef(user.uid), {
      identityDocuments,
      ...(samePrimary ? { identityDocument: { ...user.identityDocument, status } } : {}),
      updatedAt: serverTimestamp(),
    });
  }
  if (which.kind === 'identity' && user.identityDocument) {
    return updateDoc(userRef(user.uid), {
      identityDocument: { ...user.identityDocument, status, reviewedAt: serverTimestamp() },
      updatedAt: serverTimestamp(),
    });
  }
  if (which.kind === 'statement' && user.payout?.method === 'bank' && user.payout.statement) {
    return updateDoc(userRef(user.uid), {
      payout: { ...user.payout, statement: { ...user.payout.statement, status, reviewedAt: serverTimestamp() } },
      updatedAt: serverTimestamp(),
    });
  }
  if (which.kind === 'extra' && user.documents?.[which.index]) {
    const documents = user.documents.map((d, i) => (i === which.index ? { ...d, status } : d));
    return updateDoc(userRef(user.uid), { documents, updatedAt: serverTimestamp() });
  }
}

/** Verifies / rejects one document and tells the member's phone. */
export async function setDocumentStatus(user: UserDoc, which: DocumentRef, status: 'verified' | 'rejected') {
  await writeDocumentStatus(user, which, status);
  const label = listDocuments(user).find((d) => JSON.stringify(d.ref) === JSON.stringify(which))?.label ?? 'document';
  void pushEvent({ event: 'documentStatus', uid: user.uid, status, label }, status === 'verified' ? 'Document verified' : 'Document rejected');
}

export type DocumentRef =
  | { kind: 'identity' }
  | { kind: 'idSide'; doc: IdDocKind; side: IdDocSide }
  | { kind: 'statement' }
  | { kind: 'extra'; index: number };

export type UserDocument = { ref: DocumentRef; label: string; file: StoredFile };

/** Every document the user has, in display order. */
export function listDocuments(user: UserDoc): UserDocument[] {
  const out: UserDocument[] = [];
  const idDocs = user.identityDocuments;
  const hasSides = !!(idDocs?.studentPass || idDocs?.ic);
  if (hasSides) {
    for (const doc of ID_DOCS) {
      const pair = idDocs?.[doc.key];
      if (!pair) continue;
      (['front', 'back'] as const).forEach((side) => {
        if (pair[side]) out.push({ ref: { kind: 'idSide', doc: doc.key, side }, label: `${doc.label} — ${SIDE_LABEL[side]}`, file: pair[side] });
      });
    }
  } else if (user.identityDocument) {
    out.push({ ref: { kind: 'identity' }, label: user.identityDocument.label || 'Identity Document', file: user.identityDocument });
  }
  (user.documents ?? []).forEach((file, index) =>
    out.push({ ref: { kind: 'extra', index }, label: file.label || file.name, file }),
  );
  if (user.payout?.method === 'bank' && user.payout.statement) {
    out.push({ ref: { kind: 'statement' }, label: 'Bank Statement / Receipt', file: user.payout.statement });
  }
  return out;
}

/**
 * Download URL for a stored file, or null when the file was never uploaded
 * (test mode records only the file details while Firebase Storage isn't set up).
 */
export async function fileUrl(file: StoredFile): Promise<string | null> {
  if (!file.path || file.path.startsWith('not-uploaded/')) return null;
  if (isFirestoreFile(file.path)) return firestoreFileUrl(file.path);
  return getDownloadURL(ref(storage, file.path));
}

/** Uploads to users/{uid}/{folder}/…; falls back to recording the details only if Storage isn't available. */
export async function uploadFile(uid: string, folder: string, file: File, label?: string): Promise<StoredFile> {
  const ext = file.name.includes('.') ? file.name.split('.').pop() : file.type.split('/').pop();
  const path = `users/${uid}/${folder}/${Date.now()}.${ext}`;
  const base = { name: file.name, contentType: file.type || 'application/octet-stream', size: file.size, ...(label ? { label } : {}) };
  // Firestore file store first (works on the free plan); Firebase Storage as a fallback.
  try {
    return { ...base, path: await saveFileToFirestore(uid, file) };
  } catch (e) {
    if ((e as Error).message?.includes('larger than')) throw e;
    try {
      await uploadBytes(ref(storage, path), file, { contentType: base.contentType });
      return { ...base, path };
    } catch (e2) {
      console.warn('[uploadFile] upload failed, saving file details only:', e, e2);
      return { ...base, path: `not-uploaded/${uid}/${folder}/${file.name}` };
    }
  }
}

/** A side is a newly chosen File or a file already on record. */
export type IdDocsInput = Partial<Record<IdDocKind, { front: File | StoredFile; back: File | StoredFile }>>;

/** Uploads new sides and returns what to save, labelled the same way as the app. */
async function saveIdentityDocuments(uid: string, input: IdDocsInput): Promise<{ identityDocuments: IdentityDocuments; primary: StoredFile | null }> {
  const out: IdentityDocuments = {};
  for (const doc of ID_DOCS) {
    const pair = input[doc.key];
    if (!pair?.front || !pair?.back) continue;
    const save = async (side: IdDocSide, f: File | StoredFile): Promise<StoredFile> => {
      const label = `${doc.label} — ${SIDE_LABEL[side]}`;
      if (typeof File !== 'undefined' && f instanceof File) return uploadFile(uid, 'identity', f, label);
      return { ...(f as StoredFile), label };
    };
    out[doc.key] = { front: await save('front', pair.front), back: await save('back', pair.back) };
  }
  const first = out.studentPass?.front ?? out.ic?.front ?? null;
  const label = first ? (out.studentPass ? 'Student Pass' : 'Identity Card (IC)') : '';
  return { identityDocuments: out, primary: first ? { ...first, label } : null };
}

export type NewUserInput = {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  address: string;
  nric: string;
  gender: string;
  nationality: string;
  dateOfBirth: string;
  placeOfBirth: string;
  identityDocuments: IdDocsInput;
  payout: Payout;
};

/**
 * Creates the login (Firebase Authentication) and the profile (Firestore) for a new user.
 * Admin-created users are approved straight away and skip the app's onboarding steps.
 */
export async function createUser(input: NewUserInput): Promise<string> {
  const secondaryAuth = getSecondaryAuth();
  const cred = await createUserWithEmailAndPassword(secondaryAuth, input.email.trim().toLowerCase(), input.password);
  const uid = cred.user.uid;
  await signOut(secondaryAuth);

  const { identityDocuments, primary } = await saveIdentityDocuments(uid, input.identityDocuments);

  const profile: PersonalInfo = {
    fullName: input.fullName.trim(),
    nric: input.nric.trim().toUpperCase(),
    gender: input.gender,
    nationality: input.nationality,
    dateOfBirth: input.dateOfBirth,
    placeOfBirth: input.placeOfBirth || input.nationality,
    address: input.address.trim(),
  };

  await setDoc(userRef(uid), {
    uid,
    email: cred.user.email ?? input.email.trim().toLowerCase(),
    phone: input.phone,
    phoneVerified: true,
    emailVerified: true,
    onboardingStep: 'done',
    status: 'approved',
    profile,
    identityDocument: primary,
    identityDocuments,
    documents: [],
    payout: input.payout,
    createdBy: 'admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    submittedAt: serverTimestamp(),
    approvedAt: serverTimestamp(),
    approvedBy: adminId(),
  });
  return uid;
}

export type UpdateUserInput = {
  uid: string;
  previousEmail: string;
  fullName: string;
  email: string;
  phone: string;
  password?: string;
  address: string;
  nric: string;
  gender: string;
  nationality: string;
  dateOfBirth: string;
  placeOfBirth: string;
  identityDocuments: IdDocsInput;
  payout: Payout;
};

async function patchUserAuth(uid: string, email?: string, password?: string) {
  const admin = auth.currentUser;
  if (!admin) throw new Error('Not signed in');
  const body: { uid: string; email?: string; password?: string } = { uid };
  const nextEmail = email?.trim().toLowerCase();
  if (nextEmail) body.email = nextEmail;
  if (password && password.length >= 8) body.password = password;
  if (!body.email && !body.password) return;

  const res = await fetch('/api/admin/users/update-auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await admin.getIdToken()}` },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    const err = new Error(json.error || 'Could not update login credentials.');
    if (res.status === 409) (err as { code?: string }).code = 'auth/email-already-in-use';
    throw err;
  }
}

/** Updates an existing user profile (Firestore) and login email/password when provided. */
export async function updateUser(input: UpdateUserInput): Promise<void> {
  const { identityDocuments, primary } = await saveIdentityDocuments(input.uid, input.identityDocuments);

  const profile: PersonalInfo = {
    fullName: input.fullName.trim(),
    nric: input.nric.trim().toUpperCase(),
    gender: input.gender,
    nationality: input.nationality,
    dateOfBirth: input.dateOfBirth,
    placeOfBirth: input.placeOfBirth || input.nationality,
    address: input.address.trim(),
  };

  const nextEmail = input.email.trim().toLowerCase();
  const emailChanged = nextEmail !== input.previousEmail.trim().toLowerCase();
  if (emailChanged || (input.password && input.password.length >= 8)) {
    await patchUserAuth(input.uid, emailChanged ? nextEmail : undefined, input.password);
  }

  await updateDoc(userRef(input.uid), {
    email: nextEmail,
    phone: input.phone,
    profile,
    identityDocument: primary,
    identityDocuments,
    payout: input.payout,
    updatedAt: serverTimestamp(),
  });
}

function emptyProfile(): PersonalInfo {
  return { fullName: '', nric: '', gender: '', nationality: '', dateOfBirth: '', placeOfBirth: '', address: '' };
}
