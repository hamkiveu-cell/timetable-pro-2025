import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, setDoc, collection, onSnapshot, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { Printer } from 'lucide-react';

// --- CONFIGURATION AND UTILITIES ---
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const ELECTIVE_GROUPS = ['E1', 'E2', 'E3', 'E4'];

const SUBJECT_COLORS = [
    { bg: 'bg-blue-200', text: 'text-blue-900', border: 'border-blue-600' },
    { bg: 'bg-green-200', text: 'text-green-900', border: 'border-green-600' },
    { bg: 'bg-yellow-200', text: 'text-yellow-900', border: 'border-yellow-600' },
    { bg: 'bg-purple-200', text: 'text-purple-900', border: 'border-purple-600' },
    { bg: 'bg-red-200', text: 'text-red-900', border: 'border-red-600' },
    { bg: 'bg-pink-200', text: 'text-pink-900', border: 'border-pink-600' },
    { bg: 'bg-indigo-200', text: 'text-indigo-900', border: 'border-indigo-600' },
    { bg: 'bg-teal-200', text: 'text-teal-900', border: 'border-teal-600' },
    { bg: 'bg-orange-200', text: 'text-orange-900', border: 'border-orange-600' },
    { bg: 'bg-cyan-200', text: 'text-cyan-900', border: 'border-cyan-600' },
    { bg: 'bg-lime-200', text: 'text-lime-900', border: 'border-lime-600' },
    { bg: 'bg-fuchsia-200', text: 'text-fuchsia-900', border: 'border-fuchsia-600' },
];

const DEFAULT_TIME_SLOTS = [
    { time: '08:00', type: 'lesson' },
    { time: '09:00', type: 'lesson' },
    { time: '10:00', type: 'lesson' },
    { time: '11:00', type: 'break' },
    { time: '12:00', type: 'lesson' },
    { time: '13:00', type: 'lesson' },
    { time: '14:00', type: 'lesson' },
    { time: '15:00', type: 'lesson' },
];

const dbRef = { db: null, auth: null, userId: null };

const getConfigPath = (collectionName) => `artifacts/${appId}/users/${dbRef.userId}/${collectionName}`;
const getPublicScheduleDoc = () => doc(dbRef.db, `artifacts/${appId}/public/data/schedule`, 'master_schedule');

const getGrade = (className) => {
    if (!className) return 'Unknown';
    const match = className.match(/^(\d+|Grade\s*\d+)/i);
    return match ? String(match[1]).replace(/\s/g, '') : className;
};

const LoadingSpinner = () => (
    <div className="flex justify-center items-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
        <span className="ml-3 text-blue-600">Loading data...</span>
    </div>
);

// --- MAIN APPLICATION COMPONENT ---
const TimetableScheduler = () => {
    const [isAuthReady, setIsAuthReady] = useState(false);
    const [activeTab, setActiveTab] = useState('assignments');
    const [messages, setMessages] = useState([]);
    const [isGenerating, setIsGenerating] = useState(false);

    const [classes, setClasses] = useState([]);
    const [subjects, setSubjects] = useState([]);
    const [teachers, setTeachers] = useState([]);
    const [assignments, setAssignments] = useState([]);
    const [timeSlots, setTimeSlots] = useState(DEFAULT_TIME_SLOTS);
    const [schedule, setSchedule] = useState([]);

    const subjectMap = useMemo(() => {
        const map = subjects.reduce((acc, s, index) => {
            const colorIndex = index % SUBJECT_COLORS.length;
            acc[s.id] = { ...s, color: SUBJECT_COLORS[colorIndex] };
            return acc;
        }, {});
        return map;
    }, [subjects]);

    const teacherMap = useMemo(() => teachers.reduce((acc, t) => ({ ...acc, [t.id]: t }), {}), [teachers]);
    const classMap = useMemo(() => classes.reduce((acc, c) => ({ ...acc, [c.id]: c }), {}), [classes]);
    const lessonSlots = useMemo(() => timeSlots.filter(s => s.type === 'lesson').map(s => s.time), [timeSlots]);
    const allAssignmentsMap = useMemo(() => assignments.reduce((acc, a) => ({ ...acc, [a.id]: a }), {}), [assignments]);

    // --- FIREBASE INITIALIZATION ---
    useEffect(() => {
        const initializeFirebase = async () => {
            try {
                const app = initializeApp(firebaseConfig);
                dbRef.db = getFirestore(app);
                dbRef.auth = getAuth(app);

                let uid = localStorage.getItem('timetable_uid');
                if (initialAuthToken) {
                    await signInWithCustomToken(dbRef.auth, initialAuthToken);
                } else if (uid) {
                    // Optional: re-auth with custom token if backend supports
                    await signInAnonymously(dbRef.auth);
                } else {
                    const cred = await signInAnonymously(dbRef.auth);
                    uid = cred.user.uid;
                    localStorage.setItem('timetable_uid', uid);
                }

                dbRef.userId = dbRef.auth.currentUser?.uid || uid;
                setIsAuthReady(true);

                const unsubscribeAuth = onAuthStateChanged(dbRef.auth, (user) => {
                    if (user) {
                        dbRef.userId = user.uid;
                        localStorage.setItem('timetable_uid', user.uid);
                    }
                });

                return () => unsubscribeAuth();
            } catch (error) {
                console.error("Firebase Error:", error);
                setIsAuthReady(true);
                return () => {};
            }
        };

        const cleanup = initializeFirebase();
        return () => { cleanup && cleanup(); };
    }, []);

    // --- REAL-TIME LISTENERS ---
    useEffect(() => {
        if (!isAuthReady || !dbRef.db || !dbRef.userId) return;

        const collections = ['classes', 'subjects', 'teachers', 'assignments'];
        const unsubscribes = collections.map(col => {
            const colRef = collection(dbRef.db, getConfigPath(col));
            return onSnapshot(colRef, (snapshot) => {
                const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                switch (col) {
                    case 'classes': setClasses(data); break;
                    case 'subjects': setSubjects(data); break;
                    case 'teachers': setTeachers(data); break;
                    case 'assignments': setAssignments(data); break;
                }
            }, console.error);
        });

        const scheduleRef = getPublicScheduleDoc();
        const unsubSchedule = onSnapshot(scheduleRef, (doc) => {
            if (doc.exists()) {
                setSchedule(doc.data().lessons || []);
                setTimeSlots(doc.data().timeSlots || DEFAULT_TIME_SLOTS);
            }
        }, console.error);

        return () => {
            unsubscribes.forEach(u => u());
            unsubSchedule();
        };
    }, [isAuthReady]);

    // --- BATCHED CRUD ---
    const handleAdd = async (collectionName, data, successMsg) => {
        if (!dbRef.db) return;
        const batch = writeBatch(dbRef.db);
        const ref = doc(collection(dbRef.db, getConfigPath(collectionName)), data.id || crypto.randomUUID());
        batch.set(ref, { ...data, updatedAt: serverTimestamp() }, { merge: true });
        await batch.commit();
        setMessages(prev => [{ type: 'success', text: successMsg }, ...prev].slice(0, 5));
    };

    const handleDelete = async (collectionName, id, successMsg) => {
        if (!dbRef.db) return;
        try {
            await deleteDoc(doc(dbRef.db, getConfigPath(collectionName), id));
            setMessages(prev => [{ type: 'success', text: successMsg }, ...prev].slice(0, 5));
        } catch (error) {
            setMessages(prev => [{ type: 'error', text: `Delete failed.` }, ...prev].slice(0, 5));
        }
    };

    // --- AVAILABILITY CHECKS ---
    const checkTeacherAvailability = (teacherId, day, time, currentSchedule) => {
        const conflicts = currentSchedule.filter(l =>
            l.day === day && l.time === time && l.teacherId === teacherId
        );
        if (conflicts.length === 0) return true;
        return conflicts.every(l => subjectMap[l.subjectId]?.isElective);
    };

    const checkClassAvailability = (classId, day, time, currentSchedule) => {
        return !currentSchedule.some(l => l.day === day && l.time === time && l.classId === classId);
    };

    const isRepetitionAllowed = (assignmentId, day, lessonsPerWeek, currentSchedule) => {
        const currentDailyCount = currentSchedule.filter(l => l.assignmentId === assignmentId && l.day === day).length;
        const maxDaily = lessonsPerWeek > 5 ? 2 : 1;
        return currentDailyCount < maxDaily;
    };

    const getNextAdjacentLessonSlot = (currentTime) => {
        const idx = timeSlots.findIndex(s => s.time === currentTime);
        if (idx === -1 || idx + 1 >= timeSlots.length) return null;
        const next = timeSlots[idx + 1];
        return next.type === 'lesson' ? { time: next.time, index: idx + 1 } : null;
    };

    // --- GENERATE TIMETABLE (PATCHED) ---
    const generateTimetable = async () => {
        if (!dbRef.db || classes.length === 0 || subjects.length === 0 || teachers.length === 0 || assignments.length === 0) {
            setMessages(prev => [{ type: 'error', text: "Missing config." }, ...prev].slice(0, 5));
            return;
        }

        const unassignedElectives = subjects.filter(s => s.isElective && (!s.electiveGroup || !ELECTIVE_GROUPS.includes(s.electiveGroup)));
        if (unassignedElectives.length > 0) {
            setMessages(prev => [{ type: 'error', text: `Elective group missing: ${unassignedElectives.map(s => s.name).join(', ')}` }, ...prev].slice(0, 5));
            return;
        }

        setIsGenerating(true);
        let newSchedule = [];
        let classSubjectDoubleUsed = {};

        const allAssignments = assignments.map(a => ({ ...a, assignmentId: a.id }));
        const nonElectiveAssignments = allAssignments.filter(a => !subjectMap[a.subjectId]?.isElective);
        const electiveAssignments = allAssignments.filter(a => subjectMap[a.subjectId]?.isElective);

        // --- PHASE 1: ELECTIVES ---
        const gradeClassesMap = classes.reduce((acc, c) => {
            const grade = getGrade(c.name);
            if (grade && !acc[grade]) acc[grade] = [];
            if (grade) acc[grade].push(c);
            return acc;
        }, {});

        let pendingElectiveGroups = {};
        electiveAssignments.forEach(a => {
            const grade = getGrade(classMap[a.classId]?.name);
            const group = subjectMap[a.subjectId]?.electiveGroup;
            if (!pendingElectiveGroups[grade]) pendingElectiveGroups[grade] = {};
            if (!pendingElectiveGroups[grade][group]) pendingElectiveGroups[grade][group] = [];
            Array(a.lessonsPerWeek).fill(null).forEach(() => {
                pendingElectiveGroups[grade][group].push({ ...a, lessonsPerWeek: a.lessonsPerWeek });
            });
        });

        const allGrades = Object.keys(gradeClassesMap).filter(g => g !== 'Unknown');
        let electiveSuccess = true;

        for (const grade of allGrades) {
            const currentGradeClasses = gradeClassesMap[grade].map(c => c.id);
            const groupsToSchedule = ELECTIVE_GROUPS.filter(g => pendingElectiveGroups[grade]?.[g]?.length > 0);

            for (const group of groupsToSchedule) {
                let pending = pendingElectiveGroups[grade][group];
                while (pending.length > 0) {
                    let placed = false;
                    const daysShuffled = [...DAYS].sort(() => Math.random() - 0.5);
                    const slotsShuffled = [...lessonSlots].sort(() => Math.random() - 0.5);

                    for (const day of daysShuffled) {
                        for (const time of slotsShuffled) {
                            const allFree = currentGradeClasses.every(id => checkClassAvailability(id, day, time, newSchedule));
                            if (!allFree) continue;

                            const teacherIds = [...new Set(pending.map(l => l.teacherId))];
                            const teachersFree = teacherIds.every(id => checkTeacherAvailability(id, day, time, newSchedule));
                            if (!teachersFree) continue;

                            const repetitionOk = pending.every(l => isRepetitionAllowed(l.assignmentId, day, l.lessonsPerWeek, newSchedule));
                            if (!repetitionOk) continue;

                            const uniqueAssignments = [...new Set(pending.map(l => l.assignmentId))];
                            const placedLessons = [];

                            uniqueAssignments.forEach(assignId => {
                                const idx = pending.findIndex(l => l.assignmentId === assignId);
                                if (idx !== -1) {
                                    const lesson = pending[idx];
                                    placedLessons.push({
                                        ...lesson,
                                        day, time,
                                        id: crypto.randomUUID(),
                                        isElectiveGroup: true,
                                        electiveGroup: group,
                                    });
                                    pending.splice(idx, 1);
                                }
                            });

                            newSchedule.push(...placedLessons);
                            placed = true;
                            break;
                        }
                        if (placed) break;
                    }
                    if (!placed) {
                        electiveSuccess = false;
                        break;
                    }
                }
            }
        }

        // --- PHASE 2: NON-ELECTIVES ---
        let pendingNonElectives = nonElectiveAssignments.flatMap(a =>
            Array(a.lessonsPerWeek).fill({
                ...a,
                assignmentId: a.id,
                lessonsPerWeek: a.lessonsPerWeek,
            })
        );

        pendingNonElectives.sort((a, b) => {
            const aSub = subjectMap[a.subjectId];
            const bSub = subjectMap[b.subjectId];
            if (aSub?.isDoubleLessonAllowed !== bSub?.isDoubleLessonAllowed) {
                return aSub?.isDoubleLessonAllowed ? -1 : 1;
            }
            return b.lessonsPerWeek - a.lessonsPerWeek;
        });

        for (let i = 0; i < pendingNonElectives.length; i++) {
            const lesson = pendingNonElectives[i];
            const subject = subjectMap[lesson.subjectId];
            const lessonsPerWeek = lesson.lessonsPerWeek;
            let placed = false;

            const daysShuffled = [...DAYS].sort(() => Math.random() - 0.5);
            const slotsShuffled = [...lessonSlots].sort(() => Math.random() - 0.5);

            for (const day of daysShuffled) {
                if (!isRepetitionAllowed(lesson.assignmentId, day, lessonsPerWeek, newSchedule)) continue;

                for (const time of slotsShuffled) {
                    if (!checkClassAvailability(lesson.classId, day, time, newSchedule)) continue;
                    if (!checkTeacherAvailability(lesson.teacherId, day, time, newSchedule)) continue;

                    const baseLesson = { ...lesson, day, time, id: crypto.randomUUID() };

                    // Double lesson
                    if (subject?.isDoubleLessonAllowed && !classSubjectDoubleUsed[lesson.assignmentId]) {
                        const nextSlot = getNextAdjacentLessonSlot(time);
                        if (nextSlot) {
                            const nextTime = nextSlot.time;
                            const classOk = checkClassAvailability(lesson.classId, day, nextTime, newSchedule);
                            const teacherOk = checkTeacherAvailability(lesson.teacherId, day, nextTime, newSchedule);

                            const tempWithFirst = [...newSchedule, baseLesson];
                            const firstRepOk = isRepetitionAllowed(lesson.assignmentId, day, lessonsPerWeek, tempWithFirst);

                            const nextIdx = pendingNonElectives.findIndex((p, idx) => idx > i && p.assignmentId === lesson.assignmentId);
                            if (classOk && teacherOk && nextIdx !== -1 && firstRepOk) {
                                const nextLesson = pendingNonElectives[nextIdx];

                                const finalSchedule = [...tempWithFirst, { ...nextLesson, day, time: nextTime, id: crypto.randomUUID() }];
                                const secondRepOk = isRepetitionAllowed(lesson.assignmentId, day, lessonsPerWeek, finalSchedule);
                                if (!secondRepOk) continue;

                                newSchedule.push(
                                    { ...baseLesson, isDoubleStart: true, isDoubleLesson: true },
                                    { ...nextLesson, day, time: nextTime, id: crypto.randomUUID(), isDoubleStart: false, isDoubleLesson: true }
                                );

                                classSubjectDoubleUsed[lesson.assignmentId] = true;

                                // Remove higher index first
                                if (nextIdx > i) {
                                    pendingNonElectives.splice(nextIdx, 1);
                                    pendingNonElectives.splice(i, 1);
                                } else {
                                    pendingNonElectives.splice(i, 1);
                                    pendingNonElectives.splice(nextIdx, 1);
                                }
                                i--;
                                placed = true;
                                break;
                            }
                        }
                    }

                    if (!placed) {
                        newSchedule.push({ ...baseLesson, isDoubleStart: false, isDoubleLesson: false });
                        pendingNonElectives.splice(i, 1);
                        i--;
                        placed = true;
                        break;
                    }
                }
                if (placed) break;
            }
        }

        setIsGenerating(false);
        await setDoc(getPublicScheduleDoc(), { lessons: newSchedule, timeSlots }, { merge: true });
        setMessages(prev => [{ type: 'success', text: `Generated: ${newSchedule.length} lessons.` }, ...prev].slice(0, 5));
    };

    const clearTimetable = async () => {
        await setDoc(getPublicScheduleDoc(), { lessons: [] }, { merge: true });
        setMessages(prev => [{ type: 'success', text: 'Cleared.' }, ...prev].slice(0, 5));
    };

    // --- PRINT ---
    const handlePrint = (id, title) => {
        const content = document.getElementById(id);
        if (!content) return;
        const win = window.open('', '', 'height=600,width=800');
        win.document.write(`
            <html><head><title>${title}</title>
            <script src="https://cdn.tailwindcss.com"></script>
            <style>
                @media print {
                    @page { size: A4 landscape; margin: 10mm; }
                    body { font-family: system-ui; }
                    table { width: 100%; border-collapse: collapse; }
                    th, td { border: 1px solid #d1d5db; padding: 6px; font-size: 10pt; text-align: center; }
                    th { background: #f3f4f6; }
                    .page-break { page-break-before: always; }
                }
            </style>
            </head><body>
            <h1 style="text-align:center;margin:20px 0;font-size:18pt;">${title}</h1>
            ${content.outerHTML}
            </body></html>
        `);
        win.document.close();
        win.onload = () => { win.focus(); win.print(); win.close(); };
    };

    // --- RENDER WIDGETS (unchanged for brevity) ---
    // ... (ClassConfig, SubjectConfig, WorkloadConfig, TeacherConfig, AutoGeneratorControls, TimetableDisplay)

    if (!isAuthReady) return <LoadingSpinner />;

    return (
        <div className="p-4 md:p-8 bg-gray-50 min-h-screen">
            <script src="https://cdn.tailwindcss.com"></script>
            <h1 className="text-3xl font-extrabold text-blue-800 mb-6">Timetable Pro</h1>
            <p className="mb-6 text-gray-600">User ID: {dbRef.userId}</p>

            {/* Tabs, Widgets, Messages, TimetableDisplay */}
            {/* ... (same as original) */}
        </div>
    );
};

export default TimetableScheduler;