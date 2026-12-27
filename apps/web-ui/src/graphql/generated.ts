import type { DocumentTypeDecoration } from '@graphql-typed-document-node/core';
export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
export type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
export type MakeOptional<T, K extends keyof T> = Omit<T, K> & { [SubKey in K]?: Maybe<T[SubKey]> };
export type MakeMaybe<T, K extends keyof T> = Omit<T, K> & { [SubKey in K]: Maybe<T[SubKey]> };
export type MakeEmpty<T extends { [key: string]: unknown }, K extends keyof T> = { [_ in K]?: never };
export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
};

export type AchievementEvent = {
  __typename?: 'AchievementEvent';
  achievedAt: Scalars['String']['output'];
  badgeId: Scalars['String']['output'];
  category: Scalars['String']['output'];
  currentValue: Scalars['Int']['output'];
  cycleIndex: Scalars['Int']['output'];
  description: Scalars['String']['output'];
  goal: Scalars['Int']['output'];
  icon: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  scope: Scalars['String']['output'];
  tier: Scalars['String']['output'];
  title: Scalars['String']['output'];
  weekKey?: Maybe<Scalars['String']['output']>;
  weeklyStreak?: Maybe<Scalars['Int']['output']>;
};

export type AchievementProgress = {
  __typename?: 'AchievementProgress';
  achievedCount: Scalars['Int']['output'];
  badgeId: Scalars['String']['output'];
  bestWeeklyStreak: Scalars['Int']['output'];
  category: Scalars['String']['output'];
  currentValue: Scalars['Int']['output'];
  description: Scalars['String']['output'];
  goal: Scalars['Int']['output'];
  icon: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  isAchieved: Scalars['Boolean']['output'];
  lastAchievedAt?: Maybe<Scalars['String']['output']>;
  lastAchievedWeekKey?: Maybe<Scalars['String']['output']>;
  scope: Scalars['String']['output'];
  tier: Scalars['String']['output'];
  title: Scalars['String']['output'];
  updatedAt: Scalars['String']['output'];
  weeklyStreak: Scalars['Int']['output'];
};

export type AchievementSyncPayload = {
  __typename?: 'AchievementSyncPayload';
  newEventCount: Scalars['Int']['output'];
  progressCount: Scalars['Int']['output'];
  syncedAt: Scalars['String']['output'];
};

export type ActiveTimer = {
  __typename?: 'ActiveTimer';
  dateKey: Scalars['String']['output'];
  paused: Scalars['Boolean']['output'];
  rest: Scalars['Boolean']['output'];
  title?: Maybe<Scalars['String']['output']>;
  todoId?: Maybe<Scalars['String']['output']>;
};

export type AddTaskInput = {
  collectionId: Scalars['ID']['input'];
  order?: InputMaybe<Scalars['Int']['input']>;
  title: Scalars['String']['input'];
};

export type AddTodoInput = {
  content: Scalars['String']['input'];
  dateKey: Scalars['String']['input'];
  order?: InputMaybe<Scalars['Int']['input']>;
  taskId?: InputMaybe<Scalars['ID']['input']>;
};

export type AddTodoItemInput = {
  content: Scalars['String']['input'];
  scheduledStartAt?: InputMaybe<Scalars['String']['input']>;
  taskId?: InputMaybe<Scalars['ID']['input']>;
};

export type AddTodoToPageInput = {
  content: Scalars['String']['input'];
  dateKey: Scalars['String']['input'];
  pageId?: InputMaybe<Scalars['ID']['input']>;
};

export type AddTodosInput = {
  dateKey: Scalars['String']['input'];
  items: Array<AddTodoItemInput>;
};

export type ApplyTodoBreakdownInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['String']['input'];
  titles: Array<Scalars['String']['input']>;
  todoId: Scalars['String']['input'];
};

export type CarryTodosInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['ID']['input'];
  suggestions?: InputMaybe<Array<PlanSelection>>;
  targetDateKey: Scalars['String']['input'];
  targetPageId?: InputMaybe<Scalars['ID']['input']>;
  thoughtSuggestionId?: InputMaybe<Scalars['ID']['input']>;
  todoIds: Array<Scalars['ID']['input']>;
};

export type CompleteWidgetTodoInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  pageId: Scalars['String']['input'];
  timeZone?: InputMaybe<Scalars['String']['input']>;
  todoId: Scalars['String']['input'];
};

export type ControlFlowInput = {
  action: FlowAction;
  currentTodoId: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['String']['input'];
  sessionId: Scalars['String']['input'];
  version: Scalars['Int']['input'];
};

export type CreateRecurringTodoInput = {
  clientRequestId: Scalars['String']['input'];
  content: Scalars['String']['input'];
  endDateKey?: InputMaybe<Scalars['String']['input']>;
  scheduledTimeHHmm?: InputMaybe<Scalars['String']['input']>;
  sourceTodoId?: InputMaybe<Scalars['ID']['input']>;
  startDateKey: Scalars['String']['input'];
  timeZone: Scalars['String']['input'];
  weekdays: Array<Scalars['Int']['input']>;
};

export type CreateRoutineTemplateInput = {
  items: Array<RoutineTemplateItemInput>;
  name: Scalars['String']['input'];
};

export type CreateTaskCollectionInput = {
  name: Scalars['String']['input'];
  order?: InputMaybe<Scalars['Int']['input']>;
};

export type CreateThoughtInput = {
  clientRecordId: Scalars['ID']['input'];
  mode: Scalars['String']['input'];
  recordedDateKey: Scalars['String']['input'];
  sourceText: Scalars['String']['input'];
  targetDateKey: Scalars['String']['input'];
  targetPageId?: InputMaybe<Scalars['ID']['input']>;
  timezone: Scalars['String']['input'];
};

export type CreateTodoPageInput = {
  dateKey: Scalars['String']['input'];
};

export type DailyLog = {
  __typename?: 'DailyLog';
  createdAt: Scalars['String']['output'];
  dateKey: Scalars['String']['output'];
  doneCount: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  memo?: Maybe<Scalars['String']['output']>;
  monthKey: Scalars['String']['output'];
  pages: Array<DailyPage>;
  previewTodos: Array<Scalars['String']['output']>;
  restAccumulatedSeconds: Scalars['Int']['output'];
  restStartedAt?: Maybe<Scalars['String']['output']>;
  revision: Scalars['Int']['output'];
  stoppedFocusSeconds: Scalars['Int']['output'];
  todoCount: Scalars['Int']['output'];
  todos: Array<TodoItem>;
  updatedAt: Scalars['String']['output'];
  userId: Scalars['ID']['output'];
};

export type DailyLogMemoConnection = {
  __typename?: 'DailyLogMemoConnection';
  hasNextPage: Scalars['Boolean']['output'];
  items: Array<DailyLog>;
  nextCursorDateKey?: Maybe<Scalars['String']['output']>;
};

export type DailyPage = {
  __typename?: 'DailyPage';
  createdAt: Scalars['String']['output'];
  doneCount: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  order: Scalars['Int']['output'];
  todoCount: Scalars['Int']['output'];
};

export type DailyRecap = {
  __typename?: 'DailyRecap';
  dateKey: Scalars['String']['output'];
  generatedAt: Scalars['String']['output'];
  reflection?: Maybe<ThoughtSuggestion>;
  stale: Scalars['Boolean']['output'];
  suggestions: Array<PlanSuggestion>;
  summary: Scalars['String']['output'];
};

export type DayloHistoryEntry = {
  __typename?: 'DayloHistoryEntry';
  carryCount: Scalars['Int']['output'];
  completedDateKey?: Maybe<Scalars['String']['output']>;
  completedHour?: Maybe<Scalars['Int']['output']>;
  dateKey: Scalars['String']['output'];
  done: Scalars['Boolean']['output'];
  focusMinutes?: Maybe<Scalars['Int']['output']>;
  title: Scalars['String']['output'];
  todoId: Scalars['ID']['output'];
};

export type DayloSearchFilter =
  | 'DONE'
  | 'LATER'
  | 'OPEN'
  | 'THOUGHT'
  | 'TODO';

export type DayloSearchItem = {
  __typename?: 'DayloSearchItem';
  dateKey: Scalars['String']['output'];
  done?: Maybe<Scalars['Boolean']['output']>;
  id: Scalars['ID']['output'];
  kind: Scalars['String']['output'];
  text: Scalars['String']['output'];
};

export type DayloSearchPage = {
  __typename?: 'DayloSearchPage';
  items: Array<DayloSearchItem>;
  nextCursor?: Maybe<Scalars['String']['output']>;
};

export type DeactivatePushDeviceTokenInput = {
  pushToken: Scalars['String']['input'];
};

export type DeleteRoutineTemplateInput = {
  routineTemplateId: Scalars['ID']['input'];
};

export type DeleteTaskCollectionInput = {
  collectionId: Scalars['ID']['input'];
};

export type DeleteTaskInput = {
  taskId: Scalars['ID']['input'];
};

export type DeleteTodoPageInput = {
  dateKey: Scalars['String']['input'];
  pageId: Scalars['ID']['input'];
};

export type FlowAction =
  | 'COMPLETE'
  | 'RESUME'
  | 'SKIP'
  | 'STOP';

export type FlowResult = {
  __typename?: 'FlowResult';
  dailyLog: DailyLog;
  flow?: Maybe<FlowSession>;
  skippedCount: Scalars['Int']['output'];
};

export type FlowSession = {
  __typename?: 'FlowSession';
  currentTitle: Scalars['String']['output'];
  currentTodoId: Scalars['String']['output'];
  dateKey: Scalars['String']['output'];
  doneCount: Scalars['Int']['output'];
  nextTitle?: Maybe<Scalars['String']['output']>;
  nextTodoId?: Maybe<Scalars['String']['output']>;
  pageId: Scalars['String']['output'];
  paused: Scalars['Boolean']['output'];
  revision: Scalars['Int']['output'];
  sessionId: Scalars['String']['output'];
  skippedCount: Scalars['Int']['output'];
  todoCount: Scalars['Int']['output'];
  version: Scalars['Int']['output'];
};

export type LaterPage = {
  __typename?: 'LaterPage';
  items: Array<LaterThought>;
  nextCursor?: Maybe<Scalars['String']['output']>;
};

export type LaterResolution = {
  __typename?: 'LaterResolution';
  dateKey?: Maybe<Scalars['String']['output']>;
  status: Scalars['String']['output'];
  todoId?: Maybe<Scalars['ID']['output']>;
};

export type LaterThought = {
  __typename?: 'LaterThought';
  recordId: Scalars['ID']['output'];
  recordedDateKey: Scalars['String']['output'];
  start: Scalars['Int']['output'];
  suggestion?: Maybe<Scalars['String']['output']>;
  title: Scalars['String']['output'];
};

export type MovePageTodosInput = {
  beforeTodoId?: InputMaybe<Scalars['ID']['input']>;
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  removeEmptySource?: InputMaybe<Scalars['Boolean']['input']>;
  sourcePageId: Scalars['ID']['input'];
  targetOrderIds?: InputMaybe<Array<Scalars['ID']['input']>>;
  targetPageId?: InputMaybe<Scalars['ID']['input']>;
  todoIds: Array<Scalars['ID']['input']>;
};

export type MoveTaskToCollectionInput = {
  collectionId: Scalars['ID']['input'];
  taskId: Scalars['ID']['input'];
};

export type Mutation = {
  __typename?: 'Mutation';
  acceptTaskSuggestion: Task;
  addTask: Task;
  addTodo: DailyLog;
  addTodoToPage: DailyLog;
  addTodos: DailyLog;
  applyTodoBreakdown: DailyLog;
  cancelThoughtConversion: ThoughtRecord;
  carryTodos: TodoCarry;
  completeTodo: DailyLog;
  completeWidgetTodo: DailyLog;
  confirmScheduleTime: Scalars['Boolean']['output'];
  confirmThought: ThoughtRecord;
  controlFlow: FlowResult;
  convertThought: ThoughtRecord;
  createRecurringTodo: RecurringTodo;
  createRoutineTemplate: RoutineTemplate;
  createTaskCollection: TaskCollection;
  createThought: ThoughtRecord;
  createTodoPage: DailyLog;
  deactivatePushDeviceToken: Scalars['Boolean']['output'];
  deleteRoutineTemplate: Scalars['Boolean']['output'];
  deleteTask: Scalars['Boolean']['output'];
  deleteTaskCollection: Scalars['Boolean']['output'];
  deleteTodo: DailyLog;
  deleteTodoPage: DailyLog;
  dismissTaskSuggestion: TaskSuggestionResult;
  generateDailyRecap: DailyRecap;
  materializeRecurringTodos: Scalars['Int']['output'];
  movePageTodos: DailyLog;
  moveTaskToCollection: Task;
  muteTodoReminderToday: DailyLog;
  pauseTodo: DailyLog;
  previewSchedule: SchedulePreview;
  recordTaskSuggestionUsage: TaskSuggestionResult;
  registerPushDeviceToken: PushDeviceToken;
  renameTask: Task;
  renameTaskCollection: TaskCollection;
  reorderPageTodos: DailyLog;
  reorderTaskCollections: Scalars['Boolean']['output'];
  reorderTasks: Scalars['Boolean']['output'];
  reorderTodoPages: DailyLog;
  reorderTodos: DailyLog;
  resetTodo: DailyLog;
  resolveLater: LaterResolution;
  resumeTodo: DailyLog;
  saveTodoResumeNote: Scalars['String']['output'];
  setTaskFavorite: Task;
  setTodoSubtaskDone: DailyLog;
  startFlow: FlowSession;
  startRestSession: DailyLog;
  startTodo: DailyLog;
  stopRecurringTodo: Scalars['Boolean']['output'];
  stopRestSession: DailyLog;
  stopTodoFocus: DailyLog;
  suggestLater: Scalars['String']['output'];
  suggestTodoBreakdown: Array<Scalars['String']['output']>;
  syncAchievements: AchievementSyncPayload;
  undoThoughtConversion: ThoughtRecord;
  undoTodoCarry: TodoCarry;
  unmuteTodoReminder: DailyLog;
  updateNotificationSettings: NotificationSettings;
  updateRoutineTemplate: RoutineTemplate;
  updateRoutineTemplateWeekdayAssignments: Array<RoutineTemplateWeekdayAssignment>;
  updateTodoActualFocus: DailyLog;
  updateTodoContent: DailyLog;
  updateTodoSchedule: DailyLog;
  updateTodoTargetFocus: DailyLog;
  upsertDailyLog: DailyLog;
};


export type MutationAcceptTaskSuggestionArgs = {
  input: TaskSuggestionInput;
};


export type MutationAddTaskArgs = {
  input: AddTaskInput;
};


export type MutationAddTodoArgs = {
  input: AddTodoInput;
};


export type MutationAddTodoToPageArgs = {
  input: AddTodoToPageInput;
};


export type MutationAddTodosArgs = {
  input: AddTodosInput;
};


export type MutationApplyTodoBreakdownArgs = {
  input: ApplyTodoBreakdownInput;
};


export type MutationCancelThoughtConversionArgs = {
  id: Scalars['ID']['input'];
};


export type MutationCarryTodosArgs = {
  input: CarryTodosInput;
};


export type MutationCompleteTodoArgs = {
  input: TodoActionInput;
};


export type MutationCompleteWidgetTodoArgs = {
  input: CompleteWidgetTodoInput;
};


export type MutationConfirmScheduleTimeArgs = {
  input: ScheduleTimeInput;
};


export type MutationConfirmThoughtArgs = {
  choices?: InputMaybe<Array<Scalars['String']['input']>>;
  id: Scalars['ID']['input'];
};


export type MutationControlFlowArgs = {
  input: ControlFlowInput;
};


export type MutationConvertThoughtArgs = {
  classify?: InputMaybe<Scalars['Boolean']['input']>;
  id: Scalars['ID']['input'];
  includeHistory?: InputMaybe<Scalars['Boolean']['input']>;
  manualPlanning?: InputMaybe<Scalars['Boolean']['input']>;
  reviewCorrections?: InputMaybe<Scalars['Boolean']['input']>;
  reviewEmpty?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationCreateRecurringTodoArgs = {
  input: CreateRecurringTodoInput;
};


export type MutationCreateRoutineTemplateArgs = {
  input: CreateRoutineTemplateInput;
};


export type MutationCreateTaskCollectionArgs = {
  input: CreateTaskCollectionInput;
};


export type MutationCreateThoughtArgs = {
  input: CreateThoughtInput;
};


export type MutationCreateTodoPageArgs = {
  input: CreateTodoPageInput;
};


export type MutationDeactivatePushDeviceTokenArgs = {
  input: DeactivatePushDeviceTokenInput;
};


export type MutationDeleteRoutineTemplateArgs = {
  input: DeleteRoutineTemplateInput;
};


export type MutationDeleteTaskArgs = {
  input: DeleteTaskInput;
};


export type MutationDeleteTaskCollectionArgs = {
  input: DeleteTaskCollectionInput;
};


export type MutationDeleteTodoArgs = {
  input: TodoActionInput;
};


export type MutationDeleteTodoPageArgs = {
  input: DeleteTodoPageInput;
};


export type MutationDismissTaskSuggestionArgs = {
  input: TaskSuggestionInput;
};


export type MutationGenerateDailyRecapArgs = {
  dateKey: Scalars['String']['input'];
  includePastIdeas?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationMaterializeRecurringTodosArgs = {
  dateKey: Scalars['String']['input'];
};


export type MutationMovePageTodosArgs = {
  input: MovePageTodosInput;
};


export type MutationMoveTaskToCollectionArgs = {
  input: MoveTaskToCollectionInput;
};


export type MutationMuteTodoReminderTodayArgs = {
  input: TodoActionInput;
};


export type MutationPauseTodoArgs = {
  input: TodoActionInput;
};


export type MutationPreviewScheduleArgs = {
  input: SchedulePreviewInput;
};


export type MutationRecordTaskSuggestionUsageArgs = {
  input: RecordTaskSuggestionUsageInput;
};


export type MutationRegisterPushDeviceTokenArgs = {
  input: RegisterPushDeviceTokenInput;
};


export type MutationRenameTaskArgs = {
  input: RenameTaskInput;
};


export type MutationRenameTaskCollectionArgs = {
  input: RenameTaskCollectionInput;
};


export type MutationReorderPageTodosArgs = {
  input: ReorderPageTodosInput;
};


export type MutationReorderTaskCollectionsArgs = {
  input: ReorderTaskCollectionsInput;
};


export type MutationReorderTasksArgs = {
  input: ReorderTasksInput;
};


export type MutationReorderTodoPagesArgs = {
  input: ReorderTodoPagesInput;
};


export type MutationReorderTodosArgs = {
  input: ReorderTodosInput;
};


export type MutationResetTodoArgs = {
  input: TodoActionInput;
};


export type MutationResolveLaterArgs = {
  dateKey?: InputMaybe<Scalars['String']['input']>;
  recordId: Scalars['ID']['input'];
  remove?: InputMaybe<Scalars['Boolean']['input']>;
  start: Scalars['Int']['input'];
  useSuggestion?: InputMaybe<Scalars['Boolean']['input']>;
};


export type MutationResumeTodoArgs = {
  input: TodoActionInput;
};


export type MutationSaveTodoResumeNoteArgs = {
  dateKey: Scalars['String']['input'];
  expectedText: Scalars['String']['input'];
  text: Scalars['String']['input'];
  todoId: Scalars['ID']['input'];
};


export type MutationSetTaskFavoriteArgs = {
  input: SetTaskFavoriteInput;
};


export type MutationSetTodoSubtaskDoneArgs = {
  input: SetTodoSubtaskDoneInput;
};


export type MutationStartFlowArgs = {
  input: StartFlowInput;
};


export type MutationStartRestSessionArgs = {
  input: RestSessionInput;
};


export type MutationStartTodoArgs = {
  input: TodoActionInput;
};


export type MutationStopRecurringTodoArgs = {
  id: Scalars['ID']['input'];
};


export type MutationStopRestSessionArgs = {
  input: RestSessionInput;
};


export type MutationStopTodoFocusArgs = {
  input: StopTodoFocusInput;
};


export type MutationSuggestLaterArgs = {
  recordId: Scalars['ID']['input'];
  start: Scalars['Int']['input'];
};


export type MutationSuggestTodoBreakdownArgs = {
  input: SuggestTodoBreakdownInput;
};


export type MutationUndoThoughtConversionArgs = {
  id: Scalars['ID']['input'];
};


export type MutationUndoTodoCarryArgs = {
  id: Scalars['ID']['input'];
};


export type MutationUnmuteTodoReminderArgs = {
  input: TodoActionInput;
};


export type MutationUpdateNotificationSettingsArgs = {
  input: UpdateNotificationSettingsInput;
};


export type MutationUpdateRoutineTemplateArgs = {
  input: UpdateRoutineTemplateInput;
};


export type MutationUpdateRoutineTemplateWeekdayAssignmentsArgs = {
  input: UpdateRoutineTemplateWeekdayAssignmentsInput;
};


export type MutationUpdateTodoActualFocusArgs = {
  input: UpdateTodoActualFocusInput;
};


export type MutationUpdateTodoContentArgs = {
  input: UpdateTodoContentInput;
};


export type MutationUpdateTodoScheduleArgs = {
  input: UpdateTodoScheduleInput;
};


export type MutationUpdateTodoTargetFocusArgs = {
  input: UpdateTodoTargetFocusInput;
};


export type MutationUpsertDailyLogArgs = {
  input: UpsertDailyLogInput;
};

export type NotificationSettings = {
  __typename?: 'NotificationSettings';
  activeEndTime: Scalars['String']['output'];
  activeStartTime: Scalars['String']['output'];
  createdAt: Scalars['String']['output'];
  dayMode: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  intervalMinutes: Scalars['Int']['output'];
  lastEmptyTodoReminderDate?: Maybe<Scalars['String']['output']>;
  nextReminderAt?: Maybe<Scalars['String']['output']>;
  pendingIntervalMinutes?: Maybe<Scalars['Int']['output']>;
  pushEnabled: Scalars['Boolean']['output'];
  systemPermission?: Maybe<Scalars['String']['output']>;
  tone: Scalars['String']['output'];
  typeFocusStart: Scalars['Boolean']['output'];
  typeIncomplete: Scalars['Boolean']['output'];
  typeRestEnd: Scalars['Boolean']['output'];
  updatedAt: Scalars['String']['output'];
  userId: Scalars['ID']['output'];
};

export type PageCompletionDay = {
  __typename?: 'PageCompletionDay';
  completedPageCount: Scalars['Int']['output'];
  dateKey: Scalars['String']['output'];
};

export type PlanSelection = {
  id: Scalars['ID']['input'];
  title: Scalars['String']['input'];
};

export type PlanSuggestion = {
  __typename?: 'PlanSuggestion';
  id: Scalars['ID']['output'];
  title: Scalars['String']['output'];
  todoId: Scalars['ID']['output'];
};

export type PushDeviceToken = {
  __typename?: 'PushDeviceToken';
  createdAt: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  isActive: Scalars['Boolean']['output'];
  lastSeenAt: Scalars['String']['output'];
  platform: Scalars['String']['output'];
  pushToken: Scalars['String']['output'];
  updatedAt: Scalars['String']['output'];
  userId: Scalars['ID']['output'];
};

export type Query = {
  __typename?: 'Query';
  _empty?: Maybe<Scalars['String']['output']>;
  achievementHistory: Array<AchievementEvent>;
  achievementProgressList: Array<AchievementProgress>;
  activeFlow?: Maybe<FlowSession>;
  activeTimer?: Maybe<ActiveTimer>;
  activityDates: Array<Scalars['String']['output']>;
  dailyLog?: Maybe<DailyLog>;
  dailyLogsByMonth: Array<DailyLog>;
  dailyLogsWithMemo: DailyLogMemoConnection;
  dailyRecap?: Maybe<DailyRecap>;
  dayloHistory: Array<DayloHistoryEntry>;
  dayloRenewalEnabled: Scalars['Boolean']['output'];
  dayloSearch: DayloSearchPage;
  laterThoughts: LaterPage;
  linkedThoughtTodos: Array<ThoughtLinkedTodo>;
  me?: Maybe<User>;
  notificationSettings: NotificationSettings;
  pageCompletionActivity: Array<PageCompletionDay>;
  pageCompletionTotal: Scalars['Int']['output'];
  recapDates: Array<Scalars['String']['output']>;
  recurringTodos: Array<RecurringTodo>;
  routineTemplateWeekdayAssignments: Array<RoutineTemplateWeekdayAssignment>;
  routineTemplates: Array<RoutineTemplate>;
  taskCollections: Array<TaskCollection>;
  thoughtArchive: ThoughtArchivePage;
  thoughtConversionStatus: ThoughtRecord;
  thoughtRecord: ThoughtRecord;
  todoCarries: Array<TodoCarry>;
  todoResumeNote?: Maybe<Scalars['String']['output']>;
  todoSource?: Maybe<ThoughtRecord>;
};


export type QueryAchievementHistoryArgs = {
  limit?: InputMaybe<Scalars['Int']['input']>;
  offset?: InputMaybe<Scalars['Int']['input']>;
};


export type QueryActivityDatesArgs = {
  monthKey: Scalars['String']['input'];
};


export type QueryDailyLogArgs = {
  dateKey: Scalars['String']['input'];
};


export type QueryDailyLogsByMonthArgs = {
  monthKey: Scalars['String']['input'];
};


export type QueryDailyLogsWithMemoArgs = {
  cursorDateKey?: InputMaybe<Scalars['String']['input']>;
  limit?: InputMaybe<Scalars['Int']['input']>;
  monthKey?: InputMaybe<Scalars['String']['input']>;
  search?: InputMaybe<Scalars['String']['input']>;
  sortOrder?: InputMaybe<Scalars['String']['input']>;
};


export type QueryDailyRecapArgs = {
  dateKey: Scalars['String']['input'];
};


export type QueryDayloHistoryArgs = {
  through: Scalars['String']['input'];
  timezone: Scalars['String']['input'];
};


export type QueryDayloSearchArgs = {
  cursor?: InputMaybe<Scalars['String']['input']>;
  filter?: InputMaybe<DayloSearchFilter>;
  from?: InputMaybe<Scalars['String']['input']>;
  text: Scalars['String']['input'];
  through?: InputMaybe<Scalars['String']['input']>;
};


export type QueryLaterThoughtsArgs = {
  cursor?: InputMaybe<Scalars['String']['input']>;
};


export type QueryLinkedThoughtTodosArgs = {
  id: Scalars['ID']['input'];
};


export type QueryPageCompletionActivityArgs = {
  fromDateKey: Scalars['String']['input'];
  toDateKey: Scalars['String']['input'];
};


export type QueryPageCompletionTotalArgs = {
  fromDateKey: Scalars['String']['input'];
  toDateKey: Scalars['String']['input'];
};


export type QueryRecapDatesArgs = {
  monthKey: Scalars['String']['input'];
};


export type QueryThoughtArchiveArgs = {
  cursor?: InputMaybe<Scalars['String']['input']>;
  dateKey?: InputMaybe<Scalars['String']['input']>;
  limit?: InputMaybe<Scalars['Int']['input']>;
  pendingOnly?: InputMaybe<Scalars['Boolean']['input']>;
};


export type QueryThoughtConversionStatusArgs = {
  id: Scalars['ID']['input'];
};


export type QueryThoughtRecordArgs = {
  id: Scalars['ID']['input'];
};


export type QueryTodoCarriesArgs = {
  dateKey: Scalars['String']['input'];
};


export type QueryTodoResumeNoteArgs = {
  todoId: Scalars['ID']['input'];
};


export type QueryTodoSourceArgs = {
  todoId: Scalars['ID']['input'];
};

export type RecordTaskSuggestionUsageInput = {
  content: Scalars['String']['input'];
  usageDateKey: Scalars['String']['input'];
};

export type RecurringTodo = {
  __typename?: 'RecurringTodo';
  content: Scalars['String']['output'];
  endDateKey?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  scheduledTimeHHmm?: Maybe<Scalars['String']['output']>;
  sourceTodoId?: Maybe<Scalars['ID']['output']>;
  startDateKey: Scalars['String']['output'];
  timeZone: Scalars['String']['output'];
  weekdays: Array<Scalars['Int']['output']>;
};

export type RegisterPushDeviceTokenInput = {
  platform: Scalars['String']['input'];
  pushToken: Scalars['String']['input'];
};

export type RenameTaskCollectionInput = {
  collectionId: Scalars['ID']['input'];
  name: Scalars['String']['input'];
};

export type RenameTaskInput = {
  taskId: Scalars['ID']['input'];
  title: Scalars['String']['input'];
};

export type ReorderPageTodosInput = {
  dateKey: Scalars['String']['input'];
  pageId: Scalars['ID']['input'];
  todoIds: Array<Scalars['ID']['input']>;
};

export type ReorderTaskCollectionsInput = {
  collectionIds: Array<Scalars['ID']['input']>;
};

export type ReorderTasksInput = {
  taskIds: Array<Scalars['ID']['input']>;
};

export type ReorderTodoPagesInput = {
  dateKey: Scalars['String']['input'];
  pageIds: Array<Scalars['ID']['input']>;
};

export type ReorderTodosInput = {
  dateKey: Scalars['String']['input'];
  todoIds: Array<Scalars['ID']['input']>;
};

export type RestSessionInput = {
  dateKey: Scalars['String']['input'];
};

export type RoutineTemplate = {
  __typename?: 'RoutineTemplate';
  createdAt: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  items: Array<RoutineTemplateItem>;
  name: Scalars['String']['output'];
  updatedAt: Scalars['String']['output'];
  userId: Scalars['ID']['output'];
};

export type RoutineTemplateItem = {
  __typename?: 'RoutineTemplateItem';
  content: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  order: Scalars['Int']['output'];
  scheduledTimeHHmm?: Maybe<Scalars['String']['output']>;
  taskId?: Maybe<Scalars['ID']['output']>;
  titleSnapshot?: Maybe<Scalars['String']['output']>;
};

export type RoutineTemplateItemInput = {
  content: Scalars['String']['input'];
  id?: InputMaybe<Scalars['ID']['input']>;
  order?: InputMaybe<Scalars['Int']['input']>;
  scheduledTimeHHmm?: InputMaybe<Scalars['String']['input']>;
  taskId?: InputMaybe<Scalars['ID']['input']>;
  titleSnapshot?: InputMaybe<Scalars['String']['input']>;
};

export type RoutineTemplateWeekdayAssignment = {
  __typename?: 'RoutineTemplateWeekdayAssignment';
  createdAt: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  routineTemplate?: Maybe<RoutineTemplate>;
  routineTemplateId?: Maybe<Scalars['ID']['output']>;
  updatedAt: Scalars['String']['output'];
  userId: Scalars['ID']['output'];
  weekday: Scalars['Int']['output'];
};

export type RoutineTemplateWeekdayAssignmentInput = {
  routineTemplateId?: InputMaybe<Scalars['ID']['input']>;
  weekday: Scalars['Int']['input'];
};

export type ScheduleItem = {
  __typename?: 'ScheduleItem';
  content: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  scheduledStartAt?: Maybe<Scalars['String']['output']>;
  targetFocusMinutes?: Maybe<Scalars['Int']['output']>;
};

export type SchedulePreview = {
  __typename?: 'SchedulePreview';
  dateKey: Scalars['String']['output'];
  expectedRevision: Scalars['Int']['output'];
  items: Array<ScheduleItem>;
  reason: Scalars['String']['output'];
  scheduledStartAt?: Maybe<Scalars['String']['output']>;
  targetDateKey: Scalars['String']['output'];
};

export type SchedulePreviewInput = {
  availableMinutes?: InputMaybe<Scalars['Int']['input']>;
  command: Scalars['String']['input'];
  today: Scalars['String']['input'];
};

export type ScheduleTimeInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  scheduledStartAt: Scalars['String']['input'];
  todoId: Scalars['ID']['input'];
};

export type SetTaskFavoriteInput = {
  isFavorite: Scalars['Boolean']['input'];
  taskId: Scalars['ID']['input'];
};

export type SetTodoSubtaskDoneInput = {
  dateKey: Scalars['String']['input'];
  done: Scalars['Boolean']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['String']['input'];
  subtaskId: Scalars['String']['input'];
  todoId: Scalars['String']['input'];
};

export type StartFlowInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  pageId: Scalars['String']['input'];
  requestId: Scalars['String']['input'];
};

export type StopTodoFocusInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['String']['input'];
  todoId: Scalars['String']['input'];
};

export type SuggestTodoBreakdownInput = {
  dateKey: Scalars['String']['input'];
  expectedRevision: Scalars['Int']['input'];
  requestId: Scalars['String']['input'];
  todoId: Scalars['String']['input'];
};

export type Task = {
  __typename?: 'Task';
  collectionId: Scalars['String']['output'];
  createdAt?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  isArchived: Scalars['Boolean']['output'];
  isFavorite: Scalars['Boolean']['output'];
  lastUsedAt?: Maybe<Scalars['String']['output']>;
  order: Scalars['Int']['output'];
  title: Scalars['String']['output'];
  updatedAt?: Maybe<Scalars['String']['output']>;
  userId: Scalars['String']['output'];
};

export type TaskCollection = {
  __typename?: 'TaskCollection';
  createdAt: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  name: Scalars['String']['output'];
  order: Scalars['Int']['output'];
  tasks: Array<Task>;
  updatedAt: Scalars['String']['output'];
  userId: Scalars['String']['output'];
};

export type TaskSuggestionInput = {
  suggestionId: Scalars['ID']['input'];
};

export type TaskSuggestionResult = {
  __typename?: 'TaskSuggestionResult';
  count: Scalars['Int']['output'];
  displayText: Scalars['String']['output'];
  shouldSuggest: Scalars['Boolean']['output'];
  suggestionId?: Maybe<Scalars['ID']['output']>;
};

export type ThoughtArchivePage = {
  __typename?: 'ThoughtArchivePage';
  items: Array<ThoughtRecord>;
  nextCursor?: Maybe<Scalars['String']['output']>;
};

export type ThoughtLinkedTodo = {
  __typename?: 'ThoughtLinkedTodo';
  currentTitle?: Maybe<Scalars['String']['output']>;
  dateKey: Scalars['String']['output'];
  done?: Maybe<Scalars['Boolean']['output']>;
  linkState: Scalars['String']['output'];
  pageId?: Maybe<Scalars['ID']['output']>;
  status: Scalars['String']['output'];
  title: Scalars['String']['output'];
  todoId?: Maybe<Scalars['ID']['output']>;
};

export type ThoughtRecord = {
  __typename?: 'ThoughtRecord';
  affectedDates: Array<Scalars['String']['output']>;
  clientRecordId?: Maybe<Scalars['ID']['output']>;
  createdAt: Scalars['String']['output'];
  errorCode?: Maybe<Scalars['String']['output']>;
  historySuggestions: Array<ThoughtResult>;
  id: Scalars['ID']['output'];
  mode: Scalars['String']['output'];
  recordedDateKey: Scalars['String']['output'];
  results: Array<ThoughtResult>;
  sourceText: Scalars['String']['output'];
  state: Scalars['String']['output'];
  targetDateKey: Scalars['String']['output'];
  targetPageId?: Maybe<Scalars['ID']['output']>;
};

export type ThoughtResult = {
  __typename?: 'ThoughtResult';
  classification?: Maybe<Scalars['String']['output']>;
  dateKey: Scalars['String']['output'];
  end: Scalars['Int']['output'];
  explicitDate?: Maybe<Scalars['String']['output']>;
  historyDateKey?: Maybe<Scalars['String']['output']>;
  pageId?: Maybe<Scalars['ID']['output']>;
  start: Scalars['Int']['output'];
  status: Scalars['String']['output'];
  title: Scalars['String']['output'];
  todoId?: Maybe<Scalars['ID']['output']>;
};

export type ThoughtSuggestion = {
  __typename?: 'ThoughtSuggestion';
  dateKey: Scalars['String']['output'];
  days: Scalars['Int']['output'];
  id: Scalars['ID']['output'];
  sourceText: Scalars['String']['output'];
  title: Scalars['String']['output'];
};

export type TodoActionInput = {
  dateKey: Scalars['String']['input'];
  todoId: Scalars['ID']['input'];
};

export type TodoCarry = {
  __typename?: 'TodoCarry';
  canUndo: Scalars['Boolean']['output'];
  dateKey: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  sourceTodoIds: Array<Scalars['ID']['output']>;
  targetDateKey: Scalars['String']['output'];
  targetPageId: Scalars['ID']['output'];
  thoughtSuggestionId?: Maybe<Scalars['ID']['output']>;
  titles: Array<Scalars['String']['output']>;
  undone: Scalars['Boolean']['output'];
};

export type TodoItem = {
  __typename?: 'TodoItem';
  actualFocusSeconds?: Maybe<Scalars['Int']['output']>;
  completedAt?: Maybe<Scalars['String']['output']>;
  content: Scalars['String']['output'];
  createdAt: Scalars['String']['output'];
  deviationSeconds: Scalars['Int']['output'];
  done: Scalars['Boolean']['output'];
  id: Scalars['ID']['output'];
  muteReminderDateKey?: Maybe<Scalars['String']['output']>;
  order: Scalars['Int']['output'];
  pageId?: Maybe<Scalars['ID']['output']>;
  pausedAt?: Maybe<Scalars['String']['output']>;
  resumeCount: Scalars['Int']['output'];
  scheduledStartAt?: Maybe<Scalars['String']['output']>;
  startedAt?: Maybe<Scalars['String']['output']>;
  subtasks: Array<TodoSubtask>;
  suggestBreakdown: Scalars['Boolean']['output'];
  targetFocusMinutes?: Maybe<Scalars['Int']['output']>;
  taskId?: Maybe<Scalars['ID']['output']>;
  titleSnapshot?: Maybe<Scalars['String']['output']>;
};

export type TodoSubtask = {
  __typename?: 'TodoSubtask';
  completedAt?: Maybe<Scalars['String']['output']>;
  done: Scalars['Boolean']['output'];
  id: Scalars['String']['output'];
  title: Scalars['String']['output'];
};

export type UpdateNotificationSettingsInput = {
  activeEndTime?: InputMaybe<Scalars['String']['input']>;
  activeStartTime?: InputMaybe<Scalars['String']['input']>;
  dayMode?: InputMaybe<Scalars['String']['input']>;
  intervalMinutes?: InputMaybe<Scalars['Int']['input']>;
  lastEmptyTodoReminderDate?: InputMaybe<Scalars['String']['input']>;
  pushEnabled?: InputMaybe<Scalars['Boolean']['input']>;
  systemPermission?: InputMaybe<Scalars['String']['input']>;
  tone?: InputMaybe<Scalars['String']['input']>;
  typeFocusStart?: InputMaybe<Scalars['Boolean']['input']>;
  typeIncomplete?: InputMaybe<Scalars['Boolean']['input']>;
  typeRestEnd?: InputMaybe<Scalars['Boolean']['input']>;
};

export type UpdateRoutineTemplateInput = {
  items?: InputMaybe<Array<RoutineTemplateItemInput>>;
  name?: InputMaybe<Scalars['String']['input']>;
  routineTemplateId: Scalars['ID']['input'];
};

export type UpdateRoutineTemplateWeekdayAssignmentsInput = {
  assignments: Array<RoutineTemplateWeekdayAssignmentInput>;
};

export type UpdateTodoActualFocusInput = {
  actualFocusSeconds: Scalars['Int']['input'];
  dateKey: Scalars['String']['input'];
  todoId: Scalars['ID']['input'];
};

export type UpdateTodoContentInput = {
  content: Scalars['String']['input'];
  dateKey: Scalars['String']['input'];
  todoId: Scalars['ID']['input'];
};

export type UpdateTodoScheduleInput = {
  dateKey: Scalars['String']['input'];
  scheduledStartAt?: InputMaybe<Scalars['String']['input']>;
  todoId: Scalars['ID']['input'];
};

export type UpdateTodoTargetFocusInput = {
  dateKey: Scalars['String']['input'];
  targetFocusMinutes?: InputMaybe<Scalars['Int']['input']>;
  todoId: Scalars['ID']['input'];
};

export type UpsertDailyLogInput = {
  dateKey: Scalars['String']['input'];
  memo?: InputMaybe<Scalars['String']['input']>;
};

export type User = {
  __typename?: 'User';
  createdAt: Scalars['String']['output'];
  email: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  name?: Maybe<Scalars['String']['output']>;
  updatedAt: Scalars['String']['output'];
};

export type DayloHistoryQueryVariables = Exact<{
  through: Scalars['String']['input'];
  timezone: Scalars['String']['input'];
}>;


export type DayloHistoryQuery = { __typename?: 'Query', dayloHistory: Array<{ __typename?: 'DayloHistoryEntry', todoId: string, title: string, dateKey: string, done: boolean, focusMinutes?: number | null, completedHour?: number | null, completedDateKey?: string | null, carryCount: number }> };

export type TodoResumeNoteQueryVariables = Exact<{
  todoId: Scalars['ID']['input'];
}>;


export type TodoResumeNoteQuery = { __typename?: 'Query', todoResumeNote?: string | null };

export type SaveTodoResumeNoteMutationVariables = Exact<{
  todoId: Scalars['ID']['input'];
  text: Scalars['String']['input'];
  expectedText: Scalars['String']['input'];
  dateKey: Scalars['String']['input'];
}>;


export type SaveTodoResumeNoteMutation = { __typename?: 'Mutation', saveTodoResumeNote: string };

export type RepeatFieldsFragment = { __typename?: 'RecurringTodo', id: string, content: string, weekdays: Array<number>, startDateKey: string, endDateKey?: string | null, scheduledTimeHHmm?: string | null, timeZone: string };

export type RecurringTodosQueryVariables = Exact<{ [key: string]: never; }>;


export type RecurringTodosQuery = { __typename?: 'Query', recurringTodos: Array<{ __typename?: 'RecurringTodo', id: string, content: string, weekdays: Array<number>, startDateKey: string, endDateKey?: string | null, scheduledTimeHHmm?: string | null, timeZone: string }> };

export type CreateRecurringTodoMutationVariables = Exact<{
  input: CreateRecurringTodoInput;
}>;


export type CreateRecurringTodoMutation = { __typename?: 'Mutation', createRecurringTodo: { __typename?: 'RecurringTodo', id: string, content: string, weekdays: Array<number>, startDateKey: string, endDateKey?: string | null, scheduledTimeHHmm?: string | null, timeZone: string } };

export type StopRecurringTodoMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type StopRecurringTodoMutation = { __typename?: 'Mutation', stopRecurringTodo: boolean };

export type MaterializeRecurringTodosMutationVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type MaterializeRecurringTodosMutation = { __typename?: 'Mutation', materializeRecurringTodos: number };

export type PreviewScheduleMutationVariables = Exact<{
  input: SchedulePreviewInput;
}>;


export type PreviewScheduleMutation = { __typename?: 'Mutation', previewSchedule: { __typename?: 'SchedulePreview', dateKey: string, targetDateKey: string, expectedRevision: number, scheduledStartAt?: string | null, reason: string, items: Array<{ __typename?: 'ScheduleItem', id: string, content: string, scheduledStartAt?: string | null, targetFocusMinutes?: number | null }> } };

export type ConfirmScheduleTimeMutationVariables = Exact<{
  input: ScheduleTimeInput;
}>;


export type ConfirmScheduleTimeMutation = { __typename?: 'Mutation', confirmScheduleTime: boolean };

export type RecapDatesQueryVariables = Exact<{
  monthKey: Scalars['String']['input'];
}>;


export type RecapDatesQuery = { __typename?: 'Query', recapDates: Array<string> };

export type ActivityDatesQueryVariables = Exact<{
  monthKey: Scalars['String']['input'];
}>;


export type ActivityDatesQuery = { __typename?: 'Query', activityDates: Array<string> };

export type ActivityRecapFragment = { __typename?: 'DailyRecap', dateKey: string, summary: string, stale: boolean, generatedAt: string, reflection?: { __typename?: 'ThoughtSuggestion', id: string, sourceText: string, dateKey: string, days: number, title: string } | null, suggestions: Array<{ __typename?: 'PlanSuggestion', id: string, todoId: string, title: string }> };

export type DailyRecapQueryVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type DailyRecapQuery = { __typename?: 'Query', dailyRecap?: { __typename?: 'DailyRecap', dateKey: string, summary: string, stale: boolean, generatedAt: string, reflection?: { __typename?: 'ThoughtSuggestion', id: string, sourceText: string, dateKey: string, days: number, title: string } | null, suggestions: Array<{ __typename?: 'PlanSuggestion', id: string, todoId: string, title: string }> } | null };

export type GenerateDailyRecapMutationVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type GenerateDailyRecapMutation = { __typename?: 'Mutation', generateDailyRecap: { __typename?: 'DailyRecap', dateKey: string, summary: string, stale: boolean, generatedAt: string, reflection?: { __typename?: 'ThoughtSuggestion', id: string, sourceText: string, dateKey: string, days: number, title: string } | null, suggestions: Array<{ __typename?: 'PlanSuggestion', id: string, todoId: string, title: string }> } };

export type ActivityCarryFragment = { __typename?: 'TodoCarry', id: string, dateKey: string, targetDateKey: string, targetPageId: string, titles: Array<string>, thoughtSuggestionId?: string | null, sourceTodoIds: Array<string>, undone: boolean, canUndo: boolean };

export type TodoCarriesQueryVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type TodoCarriesQuery = { __typename?: 'Query', todoCarries: Array<{ __typename?: 'TodoCarry', id: string, dateKey: string, targetDateKey: string, targetPageId: string, titles: Array<string>, thoughtSuggestionId?: string | null, sourceTodoIds: Array<string>, undone: boolean, canUndo: boolean }> };

export type CarryTodosMutationVariables = Exact<{
  input: CarryTodosInput;
}>;


export type CarryTodosMutation = { __typename?: 'Mutation', carryTodos: { __typename?: 'TodoCarry', id: string, dateKey: string, targetDateKey: string, targetPageId: string, titles: Array<string>, thoughtSuggestionId?: string | null, sourceTodoIds: Array<string>, undone: boolean, canUndo: boolean } };

export type UndoTodoCarryMutationVariables = Exact<{
  id: Scalars['ID']['input'];
}>;


export type UndoTodoCarryMutation = { __typename?: 'Mutation', undoTodoCarry: { __typename?: 'TodoCarry', id: string, dateKey: string, targetDateKey: string, targetPageId: string, titles: Array<string>, thoughtSuggestionId?: string | null, sourceTodoIds: Array<string>, undone: boolean, canUndo: boolean } };

export type AchievementProgressListQueryVariables = Exact<{ [key: string]: never; }>;


export type AchievementProgressListQuery = { __typename?: 'Query', achievementProgressList: Array<{ __typename?: 'AchievementProgress', id: string, badgeId: string, title: string, description: string, icon: string, category: string, scope: string, tier: string, goal: number, currentValue: number, isAchieved: boolean, achievedCount: number, lastAchievedAt?: string | null, lastAchievedWeekKey?: string | null, weeklyStreak: number, bestWeeklyStreak: number, updatedAt: string }> };

export type DailyLogTodoFieldsFragment = { __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> };

export type DailyLogDetailFieldsFragment = { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> };

export type DailyLogsByMonthQueryVariables = Exact<{
  monthKey: Scalars['String']['input'];
}>;


export type DailyLogsByMonthQuery = { __typename?: 'Query', dailyLogsByMonth: Array<{ __typename?: 'DailyLog', id: string, userId: string, dateKey: string, monthKey: string, memo?: string | null, todoCount: number, doneCount: number, previewTodos: Array<string>, revision: number, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, pages: Array<{ __typename?: 'DailyPage', id: string, order: number, createdAt: string, todoCount: number, doneCount: number }>, todos: Array<{ __typename?: 'TodoItem', pageId?: string | null, actualFocusSeconds?: number | null, startedAt?: string | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number }> }> };

export type DailyLogsWithMemoQueryVariables = Exact<{
  limit?: InputMaybe<Scalars['Int']['input']>;
  cursorDateKey?: InputMaybe<Scalars['String']['input']>;
  monthKey?: InputMaybe<Scalars['String']['input']>;
  search?: InputMaybe<Scalars['String']['input']>;
  sortOrder?: InputMaybe<Scalars['String']['input']>;
}>;


export type DailyLogsWithMemoQuery = { __typename?: 'Query', dailyLogsWithMemo: { __typename?: 'DailyLogMemoConnection', nextCursorDateKey?: string | null, hasNextPage: boolean, items: Array<{ __typename?: 'DailyLog', id: string, dateKey: string, monthKey: string, memo?: string | null, todoCount: number, doneCount: number, previewTodos: Array<string> }> } };

export type DailyLogQueryVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type DailyLogQuery = { __typename?: 'Query', dailyLog?: { __typename?: 'DailyLog', dateKey: string, memo?: string | null } | null };

export type UpsertDailyLogMutationVariables = Exact<{
  input: UpsertDailyLogInput;
}>;


export type UpsertDailyLogMutation = { __typename?: 'Mutation', upsertDailyLog: { __typename?: 'DailyLog', dateKey: string, memo?: string | null } };

export type DailyLogByDateQueryVariables = Exact<{
  dateKey: Scalars['String']['input'];
}>;


export type DailyLogByDateQuery = { __typename?: 'Query', dailyLog?: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } | null };

export type AddTodosMutationVariables = Exact<{
  input: AddTodosInput;
}>;


export type AddTodosMutation = { __typename?: 'Mutation', addTodos: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type DeleteTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type DeleteTodoMutation = { __typename?: 'Mutation', deleteTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type StartTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type StartTodoMutation = { __typename?: 'Mutation', startTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type PauseTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type PauseTodoMutation = { __typename?: 'Mutation', pauseTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type ResumeTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type ResumeTodoMutation = { __typename?: 'Mutation', resumeTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type CompleteTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type CompleteTodoMutation = { __typename?: 'Mutation', completeTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type ResetTodoMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type ResetTodoMutation = { __typename?: 'Mutation', resetTodo: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type ReorderTodosMutationVariables = Exact<{
  input: ReorderTodosInput;
}>;


export type ReorderTodosMutation = { __typename?: 'Mutation', reorderTodos: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type UpdateTodoActualFocusMutationVariables = Exact<{
  input: UpdateTodoActualFocusInput;
}>;


export type UpdateTodoActualFocusMutation = { __typename?: 'Mutation', updateTodoActualFocus: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type UpdateTodoScheduleMutationVariables = Exact<{
  input: UpdateTodoScheduleInput;
}>;


export type UpdateTodoScheduleMutation = { __typename?: 'Mutation', updateTodoSchedule: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type UpdateTodoTargetFocusMutationVariables = Exact<{
  input: UpdateTodoTargetFocusInput;
}>;


export type UpdateTodoTargetFocusMutation = { __typename?: 'Mutation', updateTodoTargetFocus: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type MuteTodoReminderTodayMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type MuteTodoReminderTodayMutation = { __typename?: 'Mutation', muteTodoReminderToday: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type UnmuteTodoReminderMutationVariables = Exact<{
  input: TodoActionInput;
}>;


export type UnmuteTodoReminderMutation = { __typename?: 'Mutation', unmuteTodoReminder: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type StartRestSessionMutationVariables = Exact<{
  input: RestSessionInput;
}>;


export type StartRestSessionMutation = { __typename?: 'Mutation', startRestSession: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type StopRestSessionMutationVariables = Exact<{
  input: RestSessionInput;
}>;


export type StopRestSessionMutation = { __typename?: 'Mutation', stopRestSession: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type SuggestTodoBreakdownMutationVariables = Exact<{
  input: SuggestTodoBreakdownInput;
}>;


export type SuggestTodoBreakdownMutation = { __typename?: 'Mutation', suggestTodoBreakdown: Array<string> };

export type ApplyTodoBreakdownMutationVariables = Exact<{
  input: ApplyTodoBreakdownInput;
}>;


export type ApplyTodoBreakdownMutation = { __typename?: 'Mutation', applyTodoBreakdown: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type SetTodoSubtaskDoneMutationVariables = Exact<{
  input: SetTodoSubtaskDoneInput;
}>;


export type SetTodoSubtaskDoneMutation = { __typename?: 'Mutation', setTodoSubtaskDone: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type FlowStateFragment = { __typename?: 'FlowSession', sessionId: string, dateKey: string, pageId: string, currentTodoId: string, currentTitle: string, nextTodoId?: string | null, nextTitle?: string | null, version: number, revision: number, doneCount: number, todoCount: number, skippedCount: number, paused: boolean };

export type DayloExecutionQueryVariables = Exact<{ [key: string]: never; }>;


export type DayloExecutionQuery = { __typename?: 'Query', activeFlow?: { __typename?: 'FlowSession', sessionId: string, dateKey: string, pageId: string, currentTodoId: string, currentTitle: string, nextTodoId?: string | null, nextTitle?: string | null, version: number, revision: number, doneCount: number, todoCount: number, skippedCount: number, paused: boolean } | null, activeTimer?: { __typename?: 'ActiveTimer', dateKey: string, todoId?: string | null, title?: string | null, paused: boolean, rest: boolean } | null };

export type StartFlowMutationVariables = Exact<{
  input: StartFlowInput;
}>;


export type StartFlowMutation = { __typename?: 'Mutation', startFlow: { __typename?: 'FlowSession', sessionId: string, dateKey: string, pageId: string, currentTodoId: string, currentTitle: string, nextTodoId?: string | null, nextTitle?: string | null, version: number, revision: number, doneCount: number, todoCount: number, skippedCount: number, paused: boolean } };

export type ControlFlowMutationVariables = Exact<{
  input: ControlFlowInput;
}>;


export type ControlFlowMutation = { __typename?: 'Mutation', controlFlow: { __typename?: 'FlowResult', skippedCount: number, flow?: { __typename?: 'FlowSession', sessionId: string, dateKey: string, pageId: string, currentTodoId: string, currentTitle: string, nextTodoId?: string | null, nextTitle?: string | null, version: number, revision: number, doneCount: number, todoCount: number, skippedCount: number, paused: boolean } | null, dailyLog: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } } };

export type StopTodoFocusMutationVariables = Exact<{
  input: StopTodoFocusInput;
}>;


export type StopTodoFocusMutation = { __typename?: 'Mutation', stopTodoFocus: { __typename?: 'DailyLog', dateKey: string, memo?: string | null, stoppedFocusSeconds: number, restAccumulatedSeconds: number, restStartedAt?: string | null, todos: Array<{ __typename?: 'TodoItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, done: boolean, order: number, startedAt?: string | null, scheduledStartAt?: string | null, targetFocusMinutes?: number | null, pausedAt?: string | null, completedAt?: string | null, deviationSeconds: number, resumeCount: number, actualFocusSeconds?: number | null, muteReminderDateKey?: string | null, suggestBreakdown: boolean, subtasks: Array<{ __typename?: 'TodoSubtask', id: string, title: string, done: boolean, completedAt?: string | null }> }> } };

export type NotificationSettingsFieldsFragment = { __typename?: 'NotificationSettings', id: string, userId: string, pushEnabled: boolean, intervalMinutes: number, activeStartTime: string, activeEndTime: string, dayMode: string, typeRestEnd: boolean, typeIncomplete: boolean, typeFocusStart: boolean, tone: string, systemPermission?: string | null, lastEmptyTodoReminderDate?: string | null, createdAt: string, updatedAt: string };

export type NotificationSettingsQueryVariables = Exact<{ [key: string]: never; }>;


export type NotificationSettingsQuery = { __typename?: 'Query', notificationSettings: { __typename?: 'NotificationSettings', id: string, userId: string, pushEnabled: boolean, intervalMinutes: number, activeStartTime: string, activeEndTime: string, dayMode: string, typeRestEnd: boolean, typeIncomplete: boolean, typeFocusStart: boolean, tone: string, systemPermission?: string | null, lastEmptyTodoReminderDate?: string | null, createdAt: string, updatedAt: string } };

export type UpdateNotificationSettingsMutationVariables = Exact<{
  input: UpdateNotificationSettingsInput;
}>;


export type UpdateNotificationSettingsMutation = { __typename?: 'Mutation', updateNotificationSettings: { __typename?: 'NotificationSettings', id: string, userId: string, pushEnabled: boolean, intervalMinutes: number, activeStartTime: string, activeEndTime: string, dayMode: string, typeRestEnd: boolean, typeIncomplete: boolean, typeFocusStart: boolean, tone: string, systemPermission?: string | null, lastEmptyTodoReminderDate?: string | null, createdAt: string, updatedAt: string } };

export type RegisterPushDeviceTokenMutationVariables = Exact<{
  input: RegisterPushDeviceTokenInput;
}>;


export type RegisterPushDeviceTokenMutation = { __typename?: 'Mutation', registerPushDeviceToken: { __typename?: 'PushDeviceToken', id: string, pushToken: string, platform: string, isActive: boolean, updatedAt: string } };

export type RoutineTemplateFieldsFragment = { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> };

export type RoutineTemplateWeekdayAssignmentFieldsFragment = { __typename?: 'RoutineTemplateWeekdayAssignment', id: string, userId: string, weekday: number, routineTemplateId?: string | null, createdAt: string, updatedAt: string, routineTemplate?: { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> } | null };

export type RoutineTemplatesQueryVariables = Exact<{ [key: string]: never; }>;


export type RoutineTemplatesQuery = { __typename?: 'Query', routineTemplates: Array<{ __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> }> };

export type RoutineTemplateWeekdayAssignmentsQueryVariables = Exact<{ [key: string]: never; }>;


export type RoutineTemplateWeekdayAssignmentsQuery = { __typename?: 'Query', routineTemplateWeekdayAssignments: Array<{ __typename?: 'RoutineTemplateWeekdayAssignment', id: string, userId: string, weekday: number, routineTemplateId?: string | null, createdAt: string, updatedAt: string, routineTemplate?: { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> } | null }> };

export type CreateRoutineTemplateMutationVariables = Exact<{
  input: CreateRoutineTemplateInput;
}>;


export type CreateRoutineTemplateMutation = { __typename?: 'Mutation', createRoutineTemplate: { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> } };

export type UpdateRoutineTemplateMutationVariables = Exact<{
  input: UpdateRoutineTemplateInput;
}>;


export type UpdateRoutineTemplateMutation = { __typename?: 'Mutation', updateRoutineTemplate: { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> } };

export type DeleteRoutineTemplateMutationVariables = Exact<{
  input: DeleteRoutineTemplateInput;
}>;


export type DeleteRoutineTemplateMutation = { __typename?: 'Mutation', deleteRoutineTemplate: boolean };

export type UpdateRoutineTemplateWeekdayAssignmentsMutationVariables = Exact<{
  input: UpdateRoutineTemplateWeekdayAssignmentsInput;
}>;


export type UpdateRoutineTemplateWeekdayAssignmentsMutation = { __typename?: 'Mutation', updateRoutineTemplateWeekdayAssignments: Array<{ __typename?: 'RoutineTemplateWeekdayAssignment', id: string, userId: string, weekday: number, routineTemplateId?: string | null, createdAt: string, updatedAt: string, routineTemplate?: { __typename?: 'RoutineTemplate', id: string, userId: string, name: string, createdAt: string, updatedAt: string, items: Array<{ __typename?: 'RoutineTemplateItem', id: string, taskId?: string | null, titleSnapshot?: string | null, content: string, order: number, scheduledTimeHHmm?: string | null }> } | null }> };

export type TaskCollectionsQueryVariables = Exact<{ [key: string]: never; }>;


export type TaskCollectionsQuery = { __typename?: 'Query', taskCollections: Array<{ __typename?: 'TaskCollection', id: string, name: string, order: number, createdAt: string, updatedAt: string, tasks: Array<{ __typename?: 'Task', id: string, userId: string, collectionId: string, title: string, isFavorite: boolean, isArchived: boolean, order: number, lastUsedAt?: string | null, createdAt?: string | null, updatedAt?: string | null }> }> };

export type AddTaskMutationVariables = Exact<{
  input: AddTaskInput;
}>;


export type AddTaskMutation = { __typename?: 'Mutation', addTask: { __typename?: 'Task', id: string, collectionId: string, title: string, order: number, lastUsedAt?: string | null } };

export type CreateTaskCollectionMutationVariables = Exact<{
  input: CreateTaskCollectionInput;
}>;


export type CreateTaskCollectionMutation = { __typename?: 'Mutation', createTaskCollection: { __typename?: 'TaskCollection', id: string, name: string, order: number } };

export type DeleteTaskMutationVariables = Exact<{
  input: DeleteTaskInput;
}>;


export type DeleteTaskMutation = { __typename?: 'Mutation', deleteTask: boolean };

export type MoveTaskToCollectionMutationVariables = Exact<{
  input: MoveTaskToCollectionInput;
}>;


export type MoveTaskToCollectionMutation = { __typename?: 'Mutation', moveTaskToCollection: { __typename?: 'Task', id: string, collectionId: string, title: string, order: number, lastUsedAt?: string | null } };

export type ReorderTaskCollectionsMutationVariables = Exact<{
  input: ReorderTaskCollectionsInput;
}>;


export type ReorderTaskCollectionsMutation = { __typename?: 'Mutation', reorderTaskCollections: boolean };

export type ReorderTasksMutationVariables = Exact<{
  input: ReorderTasksInput;
}>;


export type ReorderTasksMutation = { __typename?: 'Mutation', reorderTasks: boolean };

export type RenameTaskMutationVariables = Exact<{
  input: RenameTaskInput;
}>;


export type RenameTaskMutation = { __typename?: 'Mutation', renameTask: { __typename?: 'Task', id: string, collectionId: string, title: string, order: number, lastUsedAt?: string | null } };

export type RenameTaskCollectionMutationVariables = Exact<{
  input: RenameTaskCollectionInput;
}>;


export type RenameTaskCollectionMutation = { __typename?: 'Mutation', renameTaskCollection: { __typename?: 'TaskCollection', id: string, name: string, order: number } };

export type DeleteTaskCollectionMutationVariables = Exact<{
  input: DeleteTaskCollectionInput;
}>;


export type DeleteTaskCollectionMutation = { __typename?: 'Mutation', deleteTaskCollection: boolean };

export type SetTaskFavoriteMutationVariables = Exact<{
  input: SetTaskFavoriteInput;
}>;


export type SetTaskFavoriteMutation = { __typename?: 'Mutation', setTaskFavorite: { __typename?: 'Task', id: string, collectionId: string, title: string, isFavorite: boolean, order: number, lastUsedAt?: string | null } };

export type RecordTaskSuggestionUsageMutationVariables = Exact<{
  input: RecordTaskSuggestionUsageInput;
}>;


export type RecordTaskSuggestionUsageMutation = { __typename?: 'Mutation', recordTaskSuggestionUsage: { __typename?: 'TaskSuggestionResult', suggestionId?: string | null, displayText: string, count: number, shouldSuggest: boolean } };

export type DismissTaskSuggestionMutationVariables = Exact<{
  input: TaskSuggestionInput;
}>;


export type DismissTaskSuggestionMutation = { __typename?: 'Mutation', dismissTaskSuggestion: { __typename?: 'TaskSuggestionResult', suggestionId?: string | null, displayText: string, count: number, shouldSuggest: boolean } };

export type AcceptTaskSuggestionMutationVariables = Exact<{
  input: TaskSuggestionInput;
}>;


export type AcceptTaskSuggestionMutation = { __typename?: 'Mutation', acceptTaskSuggestion: { __typename?: 'Task', id: string, collectionId: string, title: string, order: number, lastUsedAt?: string | null } };

export type MeQueryVariables = Exact<{ [key: string]: never; }>;


export type MeQuery = { __typename?: 'Query', me?: { __typename?: 'User', id: string, email: string } | null };

export class TypedDocumentString<TResult, TVariables>
  extends String
  implements DocumentTypeDecoration<TResult, TVariables>
{
  __apiType?: NonNullable<DocumentTypeDecoration<TResult, TVariables>['__apiType']>;
  private value: string;
  public __meta__?: Record<string, any> | undefined;

  constructor(value: string, __meta__?: Record<string, any> | undefined) {
    super(value);
    this.value = value;
    this.__meta__ = __meta__;
  }

  override toString(): string & DocumentTypeDecoration<TResult, TVariables> {
    return this.value;
  }
}
export const RepeatFieldsFragmentDoc = new TypedDocumentString(`
    fragment RepeatFields on RecurringTodo {
  id
  content
  weekdays
  startDateKey
  endDateKey
  scheduledTimeHHmm
  timeZone
}
    `, {"fragmentName":"RepeatFields"}) as unknown as TypedDocumentString<RepeatFieldsFragment, unknown>;
export const ActivityRecapFragmentDoc = new TypedDocumentString(`
    fragment ActivityRecap on DailyRecap {
  dateKey
  reflection {
    id
    sourceText
    dateKey
    days
    title
  }
  summary
  stale
  suggestions {
    id
    todoId
    title
  }
  generatedAt
}
    `, {"fragmentName":"ActivityRecap"}) as unknown as TypedDocumentString<ActivityRecapFragment, unknown>;
export const ActivityCarryFragmentDoc = new TypedDocumentString(`
    fragment ActivityCarry on TodoCarry {
  id
  dateKey
  targetDateKey
  targetPageId
  titles
  thoughtSuggestionId
  sourceTodoIds
  undone
  canUndo
}
    `, {"fragmentName":"ActivityCarry"}) as unknown as TypedDocumentString<ActivityCarryFragment, unknown>;
export const DailyLogTodoFieldsFragmentDoc = new TypedDocumentString(`
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
    `, {"fragmentName":"DailyLogTodoFields"}) as unknown as TypedDocumentString<DailyLogTodoFieldsFragment, unknown>;
export const DailyLogDetailFieldsFragmentDoc = new TypedDocumentString(`
    fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}`, {"fragmentName":"DailyLogDetailFields"}) as unknown as TypedDocumentString<DailyLogDetailFieldsFragment, unknown>;
export const FlowStateFragmentDoc = new TypedDocumentString(`
    fragment FlowState on FlowSession {
  sessionId
  dateKey
  pageId
  currentTodoId
  currentTitle
  nextTodoId
  nextTitle
  version
  revision
  doneCount
  todoCount
  skippedCount
  paused
}
    `, {"fragmentName":"FlowState"}) as unknown as TypedDocumentString<FlowStateFragment, unknown>;
export const NotificationSettingsFieldsFragmentDoc = new TypedDocumentString(`
    fragment NotificationSettingsFields on NotificationSettings {
  id
  userId
  pushEnabled
  intervalMinutes
  activeStartTime
  activeEndTime
  dayMode
  typeRestEnd
  typeIncomplete
  typeFocusStart
  tone
  systemPermission
  lastEmptyTodoReminderDate
  createdAt
  updatedAt
}
    `, {"fragmentName":"NotificationSettingsFields"}) as unknown as TypedDocumentString<NotificationSettingsFieldsFragment, unknown>;
export const RoutineTemplateFieldsFragmentDoc = new TypedDocumentString(`
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}
    `, {"fragmentName":"RoutineTemplateFields"}) as unknown as TypedDocumentString<RoutineTemplateFieldsFragment, unknown>;
export const RoutineTemplateWeekdayAssignmentFieldsFragmentDoc = new TypedDocumentString(`
    fragment RoutineTemplateWeekdayAssignmentFields on RoutineTemplateWeekdayAssignment {
  id
  userId
  weekday
  routineTemplateId
  routineTemplate {
    ...RoutineTemplateFields
  }
  createdAt
  updatedAt
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}`, {"fragmentName":"RoutineTemplateWeekdayAssignmentFields"}) as unknown as TypedDocumentString<RoutineTemplateWeekdayAssignmentFieldsFragment, unknown>;
export const DayloHistoryDocument = new TypedDocumentString(`
    query DayloHistory($through: String!, $timezone: String!) {
  dayloHistory(through: $through, timezone: $timezone) {
    todoId
    title
    dateKey
    done
    focusMinutes
    completedHour
    completedDateKey
    carryCount
  }
}
    `) as unknown as TypedDocumentString<DayloHistoryQuery, DayloHistoryQueryVariables>;
export const TodoResumeNoteDocument = new TypedDocumentString(`
    query TodoResumeNote($todoId: ID!) {
  todoResumeNote(todoId: $todoId)
}
    `) as unknown as TypedDocumentString<TodoResumeNoteQuery, TodoResumeNoteQueryVariables>;
export const SaveTodoResumeNoteDocument = new TypedDocumentString(`
    mutation SaveTodoResumeNote($todoId: ID!, $text: String!, $expectedText: String!, $dateKey: String!) {
  saveTodoResumeNote(
    todoId: $todoId
    text: $text
    expectedText: $expectedText
    dateKey: $dateKey
  )
}
    `) as unknown as TypedDocumentString<SaveTodoResumeNoteMutation, SaveTodoResumeNoteMutationVariables>;
export const RecurringTodosDocument = new TypedDocumentString(`
    query RecurringTodos {
  recurringTodos {
    ...RepeatFields
  }
}
    fragment RepeatFields on RecurringTodo {
  id
  content
  weekdays
  startDateKey
  endDateKey
  scheduledTimeHHmm
  timeZone
}`) as unknown as TypedDocumentString<RecurringTodosQuery, RecurringTodosQueryVariables>;
export const CreateRecurringTodoDocument = new TypedDocumentString(`
    mutation CreateRecurringTodo($input: CreateRecurringTodoInput!) {
  createRecurringTodo(input: $input) {
    ...RepeatFields
  }
}
    fragment RepeatFields on RecurringTodo {
  id
  content
  weekdays
  startDateKey
  endDateKey
  scheduledTimeHHmm
  timeZone
}`) as unknown as TypedDocumentString<CreateRecurringTodoMutation, CreateRecurringTodoMutationVariables>;
export const StopRecurringTodoDocument = new TypedDocumentString(`
    mutation StopRecurringTodo($id: ID!) {
  stopRecurringTodo(id: $id)
}
    `) as unknown as TypedDocumentString<StopRecurringTodoMutation, StopRecurringTodoMutationVariables>;
export const MaterializeRecurringTodosDocument = new TypedDocumentString(`
    mutation MaterializeRecurringTodos($dateKey: String!) {
  materializeRecurringTodos(dateKey: $dateKey)
}
    `) as unknown as TypedDocumentString<MaterializeRecurringTodosMutation, MaterializeRecurringTodosMutationVariables>;
export const PreviewScheduleDocument = new TypedDocumentString(`
    mutation PreviewSchedule($input: SchedulePreviewInput!) {
  previewSchedule(input: $input) {
    dateKey
    targetDateKey
    expectedRevision
    scheduledStartAt
    reason
    items {
      id
      content
      scheduledStartAt
      targetFocusMinutes
    }
  }
}
    `) as unknown as TypedDocumentString<PreviewScheduleMutation, PreviewScheduleMutationVariables>;
export const ConfirmScheduleTimeDocument = new TypedDocumentString(`
    mutation ConfirmScheduleTime($input: ScheduleTimeInput!) {
  confirmScheduleTime(input: $input)
}
    `) as unknown as TypedDocumentString<ConfirmScheduleTimeMutation, ConfirmScheduleTimeMutationVariables>;
export const RecapDatesDocument = new TypedDocumentString(`
    query RecapDates($monthKey: String!) {
  recapDates(monthKey: $monthKey)
}
    `) as unknown as TypedDocumentString<RecapDatesQuery, RecapDatesQueryVariables>;
export const ActivityDatesDocument = new TypedDocumentString(`
    query ActivityDates($monthKey: String!) {
  activityDates(monthKey: $monthKey)
}
    `) as unknown as TypedDocumentString<ActivityDatesQuery, ActivityDatesQueryVariables>;
export const DailyRecapDocument = new TypedDocumentString(`
    query DailyRecap($dateKey: String!) {
  dailyRecap(dateKey: $dateKey) {
    ...ActivityRecap
  }
}
    fragment ActivityRecap on DailyRecap {
  dateKey
  reflection {
    id
    sourceText
    dateKey
    days
    title
  }
  summary
  stale
  suggestions {
    id
    todoId
    title
  }
  generatedAt
}`) as unknown as TypedDocumentString<DailyRecapQuery, DailyRecapQueryVariables>;
export const GenerateDailyRecapDocument = new TypedDocumentString(`
    mutation GenerateDailyRecap($dateKey: String!) {
  generateDailyRecap(dateKey: $dateKey, includePastIdeas: true) {
    ...ActivityRecap
  }
}
    fragment ActivityRecap on DailyRecap {
  dateKey
  reflection {
    id
    sourceText
    dateKey
    days
    title
  }
  summary
  stale
  suggestions {
    id
    todoId
    title
  }
  generatedAt
}`) as unknown as TypedDocumentString<GenerateDailyRecapMutation, GenerateDailyRecapMutationVariables>;
export const TodoCarriesDocument = new TypedDocumentString(`
    query TodoCarries($dateKey: String!) {
  todoCarries(dateKey: $dateKey) {
    ...ActivityCarry
  }
}
    fragment ActivityCarry on TodoCarry {
  id
  dateKey
  targetDateKey
  targetPageId
  titles
  thoughtSuggestionId
  sourceTodoIds
  undone
  canUndo
}`) as unknown as TypedDocumentString<TodoCarriesQuery, TodoCarriesQueryVariables>;
export const CarryTodosDocument = new TypedDocumentString(`
    mutation CarryTodos($input: CarryTodosInput!) {
  carryTodos(input: $input) {
    ...ActivityCarry
  }
}
    fragment ActivityCarry on TodoCarry {
  id
  dateKey
  targetDateKey
  targetPageId
  titles
  thoughtSuggestionId
  sourceTodoIds
  undone
  canUndo
}`) as unknown as TypedDocumentString<CarryTodosMutation, CarryTodosMutationVariables>;
export const UndoTodoCarryDocument = new TypedDocumentString(`
    mutation UndoTodoCarry($id: ID!) {
  undoTodoCarry(id: $id) {
    ...ActivityCarry
  }
}
    fragment ActivityCarry on TodoCarry {
  id
  dateKey
  targetDateKey
  targetPageId
  titles
  thoughtSuggestionId
  sourceTodoIds
  undone
  canUndo
}`) as unknown as TypedDocumentString<UndoTodoCarryMutation, UndoTodoCarryMutationVariables>;
export const AchievementProgressListDocument = new TypedDocumentString(`
    query AchievementProgressList {
  achievementProgressList {
    id
    badgeId
    title
    description
    icon
    category
    scope
    tier
    goal
    currentValue
    isAchieved
    achievedCount
    lastAchievedAt
    lastAchievedWeekKey
    weeklyStreak
    bestWeeklyStreak
    updatedAt
  }
}
    `) as unknown as TypedDocumentString<AchievementProgressListQuery, AchievementProgressListQueryVariables>;
export const DailyLogsByMonthDocument = new TypedDocumentString(`
    query DailyLogsByMonth($monthKey: String!) {
  dailyLogsByMonth(monthKey: $monthKey) {
    id
    userId
    dateKey
    monthKey
    memo
    todoCount
    doneCount
    previewTodos
    revision
    stoppedFocusSeconds
    restAccumulatedSeconds
    restStartedAt
    pages {
      id
      order
      createdAt
      todoCount
      doneCount
    }
    todos {
      pageId
      actualFocusSeconds
      startedAt
      pausedAt
      completedAt
      deviationSeconds
      id
      taskId
      titleSnapshot
      content
      done
      order
    }
  }
}
    `) as unknown as TypedDocumentString<DailyLogsByMonthQuery, DailyLogsByMonthQueryVariables>;
export const DailyLogsWithMemoDocument = new TypedDocumentString(`
    query DailyLogsWithMemo($limit: Int, $cursorDateKey: String, $monthKey: String, $search: String, $sortOrder: String) {
  dailyLogsWithMemo(
    limit: $limit
    cursorDateKey: $cursorDateKey
    monthKey: $monthKey
    search: $search
    sortOrder: $sortOrder
  ) {
    items {
      id
      dateKey
      monthKey
      memo
      todoCount
      doneCount
      previewTodos
    }
    nextCursorDateKey
    hasNextPage
  }
}
    `) as unknown as TypedDocumentString<DailyLogsWithMemoQuery, DailyLogsWithMemoQueryVariables>;
export const DailyLogDocument = new TypedDocumentString(`
    query DailyLog($dateKey: String!) {
  dailyLog(dateKey: $dateKey) {
    dateKey
    memo
  }
}
    `) as unknown as TypedDocumentString<DailyLogQuery, DailyLogQueryVariables>;
export const UpsertDailyLogDocument = new TypedDocumentString(`
    mutation UpsertDailyLog($input: UpsertDailyLogInput!) {
  upsertDailyLog(input: $input) {
    dateKey
    memo
  }
}
    `) as unknown as TypedDocumentString<UpsertDailyLogMutation, UpsertDailyLogMutationVariables>;
export const DailyLogByDateDocument = new TypedDocumentString(`
    query DailyLogByDate($dateKey: String!) {
  dailyLog(dateKey: $dateKey) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<DailyLogByDateQuery, DailyLogByDateQueryVariables>;
export const AddTodosDocument = new TypedDocumentString(`
    mutation AddTodos($input: AddTodosInput!) {
  addTodos(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<AddTodosMutation, AddTodosMutationVariables>;
export const DeleteTodoDocument = new TypedDocumentString(`
    mutation DeleteTodo($input: TodoActionInput!) {
  deleteTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<DeleteTodoMutation, DeleteTodoMutationVariables>;
export const StartTodoDocument = new TypedDocumentString(`
    mutation StartTodo($input: TodoActionInput!) {
  startTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<StartTodoMutation, StartTodoMutationVariables>;
export const PauseTodoDocument = new TypedDocumentString(`
    mutation PauseTodo($input: TodoActionInput!) {
  pauseTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<PauseTodoMutation, PauseTodoMutationVariables>;
export const ResumeTodoDocument = new TypedDocumentString(`
    mutation ResumeTodo($input: TodoActionInput!) {
  resumeTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<ResumeTodoMutation, ResumeTodoMutationVariables>;
export const CompleteTodoDocument = new TypedDocumentString(`
    mutation CompleteTodo($input: TodoActionInput!) {
  completeTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<CompleteTodoMutation, CompleteTodoMutationVariables>;
export const ResetTodoDocument = new TypedDocumentString(`
    mutation ResetTodo($input: TodoActionInput!) {
  resetTodo(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<ResetTodoMutation, ResetTodoMutationVariables>;
export const ReorderTodosDocument = new TypedDocumentString(`
    mutation ReorderTodos($input: ReorderTodosInput!) {
  reorderTodos(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<ReorderTodosMutation, ReorderTodosMutationVariables>;
export const UpdateTodoActualFocusDocument = new TypedDocumentString(`
    mutation UpdateTodoActualFocus($input: UpdateTodoActualFocusInput!) {
  updateTodoActualFocus(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<UpdateTodoActualFocusMutation, UpdateTodoActualFocusMutationVariables>;
export const UpdateTodoScheduleDocument = new TypedDocumentString(`
    mutation UpdateTodoSchedule($input: UpdateTodoScheduleInput!) {
  updateTodoSchedule(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<UpdateTodoScheduleMutation, UpdateTodoScheduleMutationVariables>;
export const UpdateTodoTargetFocusDocument = new TypedDocumentString(`
    mutation UpdateTodoTargetFocus($input: UpdateTodoTargetFocusInput!) {
  updateTodoTargetFocus(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<UpdateTodoTargetFocusMutation, UpdateTodoTargetFocusMutationVariables>;
export const MuteTodoReminderTodayDocument = new TypedDocumentString(`
    mutation MuteTodoReminderToday($input: TodoActionInput!) {
  muteTodoReminderToday(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<MuteTodoReminderTodayMutation, MuteTodoReminderTodayMutationVariables>;
export const UnmuteTodoReminderDocument = new TypedDocumentString(`
    mutation UnmuteTodoReminder($input: TodoActionInput!) {
  unmuteTodoReminder(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<UnmuteTodoReminderMutation, UnmuteTodoReminderMutationVariables>;
export const StartRestSessionDocument = new TypedDocumentString(`
    mutation StartRestSession($input: RestSessionInput!) {
  startRestSession(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<StartRestSessionMutation, StartRestSessionMutationVariables>;
export const StopRestSessionDocument = new TypedDocumentString(`
    mutation StopRestSession($input: RestSessionInput!) {
  stopRestSession(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<StopRestSessionMutation, StopRestSessionMutationVariables>;
export const SuggestTodoBreakdownDocument = new TypedDocumentString(`
    mutation SuggestTodoBreakdown($input: SuggestTodoBreakdownInput!) {
  suggestTodoBreakdown(input: $input)
}
    `) as unknown as TypedDocumentString<SuggestTodoBreakdownMutation, SuggestTodoBreakdownMutationVariables>;
export const ApplyTodoBreakdownDocument = new TypedDocumentString(`
    mutation ApplyTodoBreakdown($input: ApplyTodoBreakdownInput!) {
  applyTodoBreakdown(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<ApplyTodoBreakdownMutation, ApplyTodoBreakdownMutationVariables>;
export const SetTodoSubtaskDoneDocument = new TypedDocumentString(`
    mutation SetTodoSubtaskDone($input: SetTodoSubtaskDoneInput!) {
  setTodoSubtaskDone(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<SetTodoSubtaskDoneMutation, SetTodoSubtaskDoneMutationVariables>;
export const DayloExecutionDocument = new TypedDocumentString(`
    query DayloExecution {
  activeFlow {
    ...FlowState
  }
  activeTimer {
    dateKey
    todoId
    title
    paused
    rest
  }
}
    fragment FlowState on FlowSession {
  sessionId
  dateKey
  pageId
  currentTodoId
  currentTitle
  nextTodoId
  nextTitle
  version
  revision
  doneCount
  todoCount
  skippedCount
  paused
}`) as unknown as TypedDocumentString<DayloExecutionQuery, DayloExecutionQueryVariables>;
export const StartFlowDocument = new TypedDocumentString(`
    mutation StartFlow($input: StartFlowInput!) {
  startFlow(input: $input) {
    ...FlowState
  }
}
    fragment FlowState on FlowSession {
  sessionId
  dateKey
  pageId
  currentTodoId
  currentTitle
  nextTodoId
  nextTitle
  version
  revision
  doneCount
  todoCount
  skippedCount
  paused
}`) as unknown as TypedDocumentString<StartFlowMutation, StartFlowMutationVariables>;
export const ControlFlowDocument = new TypedDocumentString(`
    mutation ControlFlow($input: ControlFlowInput!) {
  controlFlow(input: $input) {
    flow {
      ...FlowState
    }
    dailyLog {
      ...DailyLogDetailFields
    }
    skippedCount
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}
fragment FlowState on FlowSession {
  sessionId
  dateKey
  pageId
  currentTodoId
  currentTitle
  nextTodoId
  nextTitle
  version
  revision
  doneCount
  todoCount
  skippedCount
  paused
}`) as unknown as TypedDocumentString<ControlFlowMutation, ControlFlowMutationVariables>;
export const StopTodoFocusDocument = new TypedDocumentString(`
    mutation StopTodoFocus($input: StopTodoFocusInput!) {
  stopTodoFocus(input: $input) {
    ...DailyLogDetailFields
  }
}
    fragment DailyLogTodoFields on TodoItem {
  id
  taskId
  titleSnapshot
  content
  done
  order
  startedAt
  scheduledStartAt
  targetFocusMinutes
  pausedAt
  completedAt
  deviationSeconds
  resumeCount
  actualFocusSeconds
  muteReminderDateKey
  suggestBreakdown
  subtasks {
    id
    title
    done
    completedAt
  }
}
fragment DailyLogDetailFields on DailyLog {
  dateKey
  memo
  stoppedFocusSeconds
  restAccumulatedSeconds
  restStartedAt
  todos {
    ...DailyLogTodoFields
  }
}`) as unknown as TypedDocumentString<StopTodoFocusMutation, StopTodoFocusMutationVariables>;
export const NotificationSettingsDocument = new TypedDocumentString(`
    query NotificationSettings {
  notificationSettings {
    ...NotificationSettingsFields
  }
}
    fragment NotificationSettingsFields on NotificationSettings {
  id
  userId
  pushEnabled
  intervalMinutes
  activeStartTime
  activeEndTime
  dayMode
  typeRestEnd
  typeIncomplete
  typeFocusStart
  tone
  systemPermission
  lastEmptyTodoReminderDate
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<NotificationSettingsQuery, NotificationSettingsQueryVariables>;
export const UpdateNotificationSettingsDocument = new TypedDocumentString(`
    mutation UpdateNotificationSettings($input: UpdateNotificationSettingsInput!) {
  updateNotificationSettings(input: $input) {
    ...NotificationSettingsFields
  }
}
    fragment NotificationSettingsFields on NotificationSettings {
  id
  userId
  pushEnabled
  intervalMinutes
  activeStartTime
  activeEndTime
  dayMode
  typeRestEnd
  typeIncomplete
  typeFocusStart
  tone
  systemPermission
  lastEmptyTodoReminderDate
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<UpdateNotificationSettingsMutation, UpdateNotificationSettingsMutationVariables>;
export const RegisterPushDeviceTokenDocument = new TypedDocumentString(`
    mutation RegisterPushDeviceToken($input: RegisterPushDeviceTokenInput!) {
  registerPushDeviceToken(input: $input) {
    id
    pushToken
    platform
    isActive
    updatedAt
  }
}
    `) as unknown as TypedDocumentString<RegisterPushDeviceTokenMutation, RegisterPushDeviceTokenMutationVariables>;
export const RoutineTemplatesDocument = new TypedDocumentString(`
    query RoutineTemplates {
  routineTemplates {
    ...RoutineTemplateFields
  }
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<RoutineTemplatesQuery, RoutineTemplatesQueryVariables>;
export const RoutineTemplateWeekdayAssignmentsDocument = new TypedDocumentString(`
    query RoutineTemplateWeekdayAssignments {
  routineTemplateWeekdayAssignments {
    ...RoutineTemplateWeekdayAssignmentFields
  }
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}
fragment RoutineTemplateWeekdayAssignmentFields on RoutineTemplateWeekdayAssignment {
  id
  userId
  weekday
  routineTemplateId
  routineTemplate {
    ...RoutineTemplateFields
  }
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<RoutineTemplateWeekdayAssignmentsQuery, RoutineTemplateWeekdayAssignmentsQueryVariables>;
export const CreateRoutineTemplateDocument = new TypedDocumentString(`
    mutation CreateRoutineTemplate($input: CreateRoutineTemplateInput!) {
  createRoutineTemplate(input: $input) {
    ...RoutineTemplateFields
  }
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<CreateRoutineTemplateMutation, CreateRoutineTemplateMutationVariables>;
export const UpdateRoutineTemplateDocument = new TypedDocumentString(`
    mutation UpdateRoutineTemplate($input: UpdateRoutineTemplateInput!) {
  updateRoutineTemplate(input: $input) {
    ...RoutineTemplateFields
  }
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<UpdateRoutineTemplateMutation, UpdateRoutineTemplateMutationVariables>;
export const DeleteRoutineTemplateDocument = new TypedDocumentString(`
    mutation DeleteRoutineTemplate($input: DeleteRoutineTemplateInput!) {
  deleteRoutineTemplate(input: $input)
}
    `) as unknown as TypedDocumentString<DeleteRoutineTemplateMutation, DeleteRoutineTemplateMutationVariables>;
export const UpdateRoutineTemplateWeekdayAssignmentsDocument = new TypedDocumentString(`
    mutation UpdateRoutineTemplateWeekdayAssignments($input: UpdateRoutineTemplateWeekdayAssignmentsInput!) {
  updateRoutineTemplateWeekdayAssignments(input: $input) {
    ...RoutineTemplateWeekdayAssignmentFields
  }
}
    fragment RoutineTemplateFields on RoutineTemplate {
  id
  userId
  name
  items {
    id
    taskId
    titleSnapshot
    content
    order
    scheduledTimeHHmm
  }
  createdAt
  updatedAt
}
fragment RoutineTemplateWeekdayAssignmentFields on RoutineTemplateWeekdayAssignment {
  id
  userId
  weekday
  routineTemplateId
  routineTemplate {
    ...RoutineTemplateFields
  }
  createdAt
  updatedAt
}`) as unknown as TypedDocumentString<UpdateRoutineTemplateWeekdayAssignmentsMutation, UpdateRoutineTemplateWeekdayAssignmentsMutationVariables>;
export const TaskCollectionsDocument = new TypedDocumentString(`
    query TaskCollections {
  taskCollections {
    id
    name
    order
    createdAt
    updatedAt
    tasks {
      id
      userId
      collectionId
      title
      isFavorite
      isArchived
      order
      lastUsedAt
      createdAt
      updatedAt
    }
  }
}
    `) as unknown as TypedDocumentString<TaskCollectionsQuery, TaskCollectionsQueryVariables>;
export const AddTaskDocument = new TypedDocumentString(`
    mutation AddTask($input: AddTaskInput!) {
  addTask(input: $input) {
    id
    collectionId
    title
    order
    lastUsedAt
  }
}
    `) as unknown as TypedDocumentString<AddTaskMutation, AddTaskMutationVariables>;
export const CreateTaskCollectionDocument = new TypedDocumentString(`
    mutation CreateTaskCollection($input: CreateTaskCollectionInput!) {
  createTaskCollection(input: $input) {
    id
    name
    order
  }
}
    `) as unknown as TypedDocumentString<CreateTaskCollectionMutation, CreateTaskCollectionMutationVariables>;
export const DeleteTaskDocument = new TypedDocumentString(`
    mutation DeleteTask($input: DeleteTaskInput!) {
  deleteTask(input: $input)
}
    `) as unknown as TypedDocumentString<DeleteTaskMutation, DeleteTaskMutationVariables>;
export const MoveTaskToCollectionDocument = new TypedDocumentString(`
    mutation MoveTaskToCollection($input: MoveTaskToCollectionInput!) {
  moveTaskToCollection(input: $input) {
    id
    collectionId
    title
    order
    lastUsedAt
  }
}
    `) as unknown as TypedDocumentString<MoveTaskToCollectionMutation, MoveTaskToCollectionMutationVariables>;
export const ReorderTaskCollectionsDocument = new TypedDocumentString(`
    mutation ReorderTaskCollections($input: ReorderTaskCollectionsInput!) {
  reorderTaskCollections(input: $input)
}
    `) as unknown as TypedDocumentString<ReorderTaskCollectionsMutation, ReorderTaskCollectionsMutationVariables>;
export const ReorderTasksDocument = new TypedDocumentString(`
    mutation ReorderTasks($input: ReorderTasksInput!) {
  reorderTasks(input: $input)
}
    `) as unknown as TypedDocumentString<ReorderTasksMutation, ReorderTasksMutationVariables>;
export const RenameTaskDocument = new TypedDocumentString(`
    mutation RenameTask($input: RenameTaskInput!) {
  renameTask(input: $input) {
    id
    collectionId
    title
    order
    lastUsedAt
  }
}
    `) as unknown as TypedDocumentString<RenameTaskMutation, RenameTaskMutationVariables>;
export const RenameTaskCollectionDocument = new TypedDocumentString(`
    mutation RenameTaskCollection($input: RenameTaskCollectionInput!) {
  renameTaskCollection(input: $input) {
    id
    name
    order
  }
}
    `) as unknown as TypedDocumentString<RenameTaskCollectionMutation, RenameTaskCollectionMutationVariables>;
export const DeleteTaskCollectionDocument = new TypedDocumentString(`
    mutation DeleteTaskCollection($input: DeleteTaskCollectionInput!) {
  deleteTaskCollection(input: $input)
}
    `) as unknown as TypedDocumentString<DeleteTaskCollectionMutation, DeleteTaskCollectionMutationVariables>;
export const SetTaskFavoriteDocument = new TypedDocumentString(`
    mutation SetTaskFavorite($input: SetTaskFavoriteInput!) {
  setTaskFavorite(input: $input) {
    id
    collectionId
    title
    isFavorite
    order
    lastUsedAt
  }
}
    `) as unknown as TypedDocumentString<SetTaskFavoriteMutation, SetTaskFavoriteMutationVariables>;
export const RecordTaskSuggestionUsageDocument = new TypedDocumentString(`
    mutation RecordTaskSuggestionUsage($input: RecordTaskSuggestionUsageInput!) {
  recordTaskSuggestionUsage(input: $input) {
    suggestionId
    displayText
    count
    shouldSuggest
  }
}
    `) as unknown as TypedDocumentString<RecordTaskSuggestionUsageMutation, RecordTaskSuggestionUsageMutationVariables>;
export const DismissTaskSuggestionDocument = new TypedDocumentString(`
    mutation DismissTaskSuggestion($input: TaskSuggestionInput!) {
  dismissTaskSuggestion(input: $input) {
    suggestionId
    displayText
    count
    shouldSuggest
  }
}
    `) as unknown as TypedDocumentString<DismissTaskSuggestionMutation, DismissTaskSuggestionMutationVariables>;
export const AcceptTaskSuggestionDocument = new TypedDocumentString(`
    mutation AcceptTaskSuggestion($input: TaskSuggestionInput!) {
  acceptTaskSuggestion(input: $input) {
    id
    collectionId
    title
    order
    lastUsedAt
  }
}
    `) as unknown as TypedDocumentString<AcceptTaskSuggestionMutation, AcceptTaskSuggestionMutationVariables>;
export const MeDocument = new TypedDocumentString(`
    query Me {
  me {
    id
    email
  }
}
    `) as unknown as TypedDocumentString<MeQuery, MeQueryVariables>;