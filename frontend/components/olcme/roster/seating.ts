import type { ExamRoomItem, PreviewStudent, SeatingMode } from '../types';

type SeatRoom = Pick<ExamRoomItem, 'capacity' | 'seat_start' | 'seat_gap' | 'inactive_seats'>;

/** Aralık ve tek numaralar: "5, 12, 18-20". */
export function parseInactiveSeats(text: string): number[] {
  const found: number[] = [];
  for (const raw of text.split(/[,;]+/)) {
    const token = raw.trim();
    if (!token) continue;
    const range = token.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (range) {
      let a = Number(range[1]);
      let b = Number(range[2]);
      if (a > b) [a, b] = [b, a];
      if (a < 1) a = 1;
      const last = Math.min(b, a + 500);
      for (let n = a; n <= last; n += 1) found.push(n);
      continue;
    }
    if (/^\d+$/.test(token)) {
      const n = Number(token);
      if (n >= 1) found.push(n);
    }
  }
  return [...new Set(found)].sort((a, b) => a - b).slice(0, 2000);
}

export function formatInactiveSeats(seats: number[] | undefined): string {
  const nums = [...new Set((seats || [])
    .map(n => Math.floor(Number(n)))
    .filter(n => n >= 1))].sort((a, b) => a - b);
  if (!nums.length) return '';
  const parts: string[] = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i <= nums.length; i += 1) {
    const n = nums[i];
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    start = n;
    prev = n;
  }
  return parts.join(', ');
}

export function inactiveSeatSet(seats: number[] | undefined): Set<number> {
  return new Set(parseInactiveSeats(formatInactiveSeats(seats)));
}

/** Ara boşluk uygulanmış, pasifler dahil bütün numaralı yerler. */
export function candidateSeats(room: SeatRoom): number[] {
  const cap = Math.max(0, Math.floor(Number(room.capacity) || 0));
  const start = Math.max(1, Math.floor(Number(room.seat_start) || 1));
  const gap = Math.max(0, Math.floor(Number(room.seat_gap) || 0));
  if (cap === 0) return [];
  const end = start + cap - 1;
  const out: number[] = [];
  for (let n = start; n <= end; n += gap + 1) out.push(n);
  return out;
}

export function seatNumbers(room: SeatRoom): number[] {
  const skip = inactiveSeatSet(room.inactive_seats);
  return candidateSeats(room).filter(n => !skip.has(n));
}

export type SeatedStudent = PreviewStudent & {
  room_name: string;
  room_index: number;
  seat_no: number;
  session_index?: number;
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWith<T>(items: T[], rand: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function shuffle<T>(items: T[]): T[] {
  return shuffleWith(items, Math.random);
}

function orderStudentsWith(students: PreviewStudent[], mode: SeatingMode, rand: () => number): PreviewStudent[] {
  if (mode === 'sequential') {
    return [...students].sort((a, b) =>
      `${a.soyad} ${a.ad}`.localeCompare(`${b.soyad} ${b.ad}`, 'tr')
      || a.student_id - b.student_id,
    );
  }
  if (mode === 'cross') {
    const buckets = new Map<string, PreviewStudent[]>();
    for (const st of shuffleWith(students, rand)) {
      const key = String(st.sinif_seviyesi_id || st.sinif || st.deneme_paketi_id || 'x');
      buckets.set(key, [...(buckets.get(key) || []), st]);
    }
    const ordered: PreviewStudent[] = [];
    const keys = [...buckets.keys()];
    while (ordered.length < students.length) {
      for (const key of keys) {
        const next = buckets.get(key)?.shift();
        if (next) ordered.push(next);
      }
    }
    return ordered;
  }
  return shuffleWith(students, rand);
}

function orderStudents(students: PreviewStudent[], mode: SeatingMode): PreviewStudent[] {
  return orderStudentsWith(students, mode, Math.random);
}

export type PlannedRoom = {
  room_index: number;      // submit'te giden filtrelenmiş activeRooms indeksi (P0 düzeltmesi)
  original_index: number;  // form state rooms[] indeksi
  session_index?: number;
  room_name: string;
  capacity: number;
  all_seats: number[];
  usable_seats: number[];
  passive_seats: number[];
  seating_mode: SeatingMode;
  students: SeatedStudent[];
};

export type SeatingPlan = {
  seated: SeatedStudent[];
  rooms: PlannedRoom[];
  unplaced: { student: PreviewStudent; session_index?: number }[];
};

function buildCohortPlan(
  students: PreviewStudent[],
  rooms: { room: ExamRoomItem; activeIndex: number; originalIndex: number }[],
  sessionIndex: number | undefined,
  globalSeed: number,
  roomSeeds: Record<number, number>,
): { seated: SeatedStudent[]; plannedRooms: PlannedRoom[]; unplaced: { student: PreviewStudent; session_index?: number }[] } {
  const allSequential = rooms.length > 0 && rooms.every(x => (x.room.seating_mode || 'shuffle') === 'sequential');
  const sortedBase = [...students].sort((a, b) =>
    `${a.soyad} ${a.ad}`.localeCompare(`${b.soyad} ${b.ad}`, 'tr')
    || a.student_id - b.student_id,
  );
  // Eğer salonlardan biri bile Karışık/Çapraz ise, salonlar arası dengeli dağılım için
  // önce tüm kohortu deterministik globalSeed ile karıştır (A-M / N-Z dilimlenmesini çözer).
  const queue = allSequential
    ? sortedBase
    : shuffleWith(sortedBase, mulberry32((globalSeed + 1) * 2654435761 + (sessionIndex ?? 0) * 97));

  const seated: SeatedStudent[] = [];
  const plannedRooms: PlannedRoom[] = [];
  let cursor = 0;

  for (const { room, activeIndex, originalIndex } of rooms) {
    const allSeats = candidateSeats(room);
    const skip = inactiveSeatSet(room.inactive_seats);
    const usableSeats = allSeats.filter(n => !skip.has(n));
    const passiveSeats = allSeats.filter(n => skip.has(n));
    const chunk = queue.slice(cursor, cursor + usableSeats.length);
    cursor += chunk.length;
    const mode = room.seating_mode || 'shuffle';
    const rSeed = (roomSeeds[originalIndex] ?? 0) + (globalSeed * 31) + (originalIndex + 1) * 1013 + (sessionIndex ?? 0) * 17;
    const ordered = orderStudentsWith(chunk, mode, mulberry32(rSeed));
    const roomStudents: SeatedStudent[] = ordered.map((st, i) => ({
      ...st,
      room_name: room.name,
      room_index: activeIndex,
      seat_no: usableSeats[i],
      session_index: sessionIndex,
    }));
    seated.push(...roomStudents);
    plannedRooms.push({
      room_index: activeIndex,
      original_index: originalIndex,
      session_index: sessionIndex,
      room_name: room.name,
      capacity: room.capacity,
      all_seats: allSeats,
      usable_seats: usableSeats,
      passive_seats: passiveSeats,
      seating_mode: mode,
      students: roomStudents,
    });
  }

  const unplaced = queue.slice(cursor).map(student => ({ student, session_index: sessionIndex }));
  return { seated, plannedRooms, unplaced };
}

/**
 * Her salon için bağımsız seed kullanan deterministik oturma planı.
 * Tek salonun modu değiştiğinde veya tek salon karıştırıldığında diğer salonlar bozulmaz.
 * room_index her zaman submit sırasında gönderilen aktif salon dizisinin indeksidir.
 */
export function buildSeatingPlan(
  students: PreviewStudent[],
  rooms: ExamRoomItem[],
  sessions: { schedule_preference?: string }[] | undefined,
  globalSeed: number,
  roomSeeds: Record<number, number> = {},
): SeatingPlan {
  const activeRooms = rooms
    .map((room, originalIndex) => ({ room, originalIndex }))
    .filter(x => x.room.name.trim() && x.room.capacity > 0)
    .map((x, activeIndex) => ({ ...x, activeIndex }));

  if (!activeRooms.length || !students.length) {
    return {
      seated: [],
      rooms: activeRooms.map(({ room, activeIndex, originalIndex }) => {
        const allSeats = candidateSeats(room);
        const skip = inactiveSeatSet(room.inactive_seats);
        return {
          room_index: activeIndex,
          original_index: originalIndex,
          session_index: room.session_index ?? undefined,
          room_name: room.name,
          capacity: room.capacity,
          all_seats: allSeats,
          usable_seats: allSeats.filter(n => !skip.has(n)),
          passive_seats: allSeats.filter(n => skip.has(n)),
          seating_mode: room.seating_mode || 'shuffle',
          students: [],
        };
      }),
      unplaced: students.map(student => ({ student })),
    };
  }

  if (!sessions || sessions.length < 2) {
    const res = buildCohortPlan(students, activeRooms, undefined, globalSeed, roomSeeds);
    return { seated: res.seated, rooms: res.plannedRooms, unplaced: res.unplaced };
  }

  const seated: SeatedStudent[] = [];
  const plannedRooms: PlannedRoom[] = [];
  const unplaced: { student: PreviewStudent; session_index?: number }[] = [];

  sessions.forEach((sess, si) => {
    const pref = sess.schedule_preference || 'FARKETMEZ';
    const cohort = students.filter(st => {
      const group = st.schedule_group || 'HAFTA_ICI';
      return pref === 'FARKETMEZ' || group === pref;
    });
    const sessionRooms = activeRooms.filter(x => x.room.session_index == null || x.room.session_index === si);
    const res = buildCohortPlan(cohort, sessionRooms, si, globalSeed, roomSeeds);
    seated.push(...res.seated);
    plannedRooms.push(...res.plannedRooms);
    unplaced.push(...res.unplaced);
  });

  return { seated, rooms: plannedRooms, unplaced };
}

function placeStudents(
  students: PreviewStudent[],
  rooms: { room: ExamRoomItem; roomIndex: number }[],
  sessionIndex: number | undefined,
  fallbackMode: SeatingMode,
): SeatedStudent[] {
  const queue = [...students].sort((a, b) =>
    `${a.soyad} ${a.ad}`.localeCompare(`${b.soyad} ${b.ad}`, 'tr'),
  );
  const out: SeatedStudent[] = [];
  let cursor = 0;
  for (const { room, roomIndex } of rooms) {
    const seats = seatNumbers(room);
    const chunk = queue.slice(cursor, cursor + seats.length);
    cursor += chunk.length;
    const ordered = orderStudents(chunk, room.seating_mode || fallbackMode);
    ordered.forEach((st, i) => {
      out.push({
        ...st,
        room_name: room.name,
        room_index: roomIndex,
        seat_no: seats[i],
        session_index: sessionIndex,
      });
    });
  }
  return out;
}

export function previewSeating(
  students: PreviewStudent[],
  rooms: ExamRoomItem[],
  mode: SeatingMode,
  sessions?: { schedule_preference?: string }[],
): SeatedStudent[] {
  const usable = rooms
    .map((room, roomIndex) => ({ room, roomIndex }))
    .filter(x => x.room.name.trim() && x.room.capacity > 0);
  if (!students.length || !usable.length) return [];

  if (!sessions || sessions.length < 2) {
    return placeStudents(students, usable, undefined, mode);
  }

  const out: SeatedStudent[] = [];
  sessions.forEach((sess, si) => {
    const pref = sess.schedule_preference || 'FARKETMEZ';
    const cohort = students.filter(st => {
      const group = st.schedule_group || 'HAFTA_ICI';
      return pref === 'FARKETMEZ' || group === pref;
    });
    const sessionRooms = usable.filter(x => x.room.session_index == null || x.room.session_index === si);
    out.push(...placeStudents(cohort, sessionRooms, si, mode));
  });
  return out;
}

export function groupSeated(rows: SeatedStudent[]) {
  const map = new Map<string, SeatedStudent[]>();
  for (const r of rows) {
    map.set(r.room_name, [...(map.get(r.room_name) || []), r]);
  }
  return [...map.entries()];
}

export type SessionClock = {
  name?: string;
  session_date?: string;
  start_time?: string;
  end_time?: string;
};

/** Aynı takvim gününde saat aralıkları kesişiyor mu. Tarihi boşsa çakışma sayılmaz. */
export function sessionsShareClock(a: SessionClock, b: SessionClock): boolean {
  if (!a.session_date || !b.session_date || a.session_date !== b.session_date) return false;
  const aStart = a.start_time || '00:00';
  const aEnd = a.end_time || '23:59';
  const bStart = b.start_time || '00:00';
  const bEnd = b.end_time || '23:59';
  return aStart < bEnd && bStart < aEnd;
}

/** Aynı salon adı, çakışmayan oturumlarda tekrar kullanılabilir. */
export function sameSalonReuseError(
  rooms: { name: string; session_index?: number | null }[],
  sessions: SessionClock[],
): string {
  const groups = new Map<string, { name: string; session_index: number | null }[]>();
  for (const room of rooms) {
    const name = room.name.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('tr');
    const row = { name, session_index: room.session_index ?? null };
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const label = rows[0].name;
    if (rows.some(row => row.session_index == null)) {
      return `${label} tüm oturumlarda açık. Aynı salonu ikinci kez eklemeyin; oturumu seçin.`;
    }
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i].session_index;
        const b = rows[j].session_index;
        if (a == null || b == null) continue;
        if (a === b) return `${label} aynı oturumda iki kez var.`;
        const left = sessions[a];
        const right = sessions[b];
        if (left && right && sessionsShareClock(left, right)) {
          const leftName = left.name || `${a + 1}. oturum`;
          const rightName = right.name || `${b + 1}. oturum`;
          return `${label}, ${leftName} ve ${rightName} oturumlarında aynı gün ve saatte. Günü veya saati farklıysa salon tekrar eklenebilir.`;
        }
      }
    }
  }
  return '';
}
