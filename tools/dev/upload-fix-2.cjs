const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'

// ═══════ 1. ChatInput：重试要带真实 Key 校验；附件未就绪点发送给提示 ═══════
{
  const p = ROOT + '/web/src/components/chatInput/ChatInput.tsx'
  let s = fs.readFileSync(p, 'utf8')

  s = s.replace(
    `  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureAttachmentKey()) {
        retryDraftAttachment(sessionId, id, useSettings.getState().apiKey ?? '', inlineImages)
      }
    },
    [sessionId, inlineImages]
  )`,
    `  const retryFile = useCallback(
    (id: string) => {
      // 用真实附件做 Key 校验：以前传空数组，空 Key 也会直接发起上传，必然 401
      const attachment = getDraft(sessionId).attachments.find((item) => item.id === id)
      if (!attachment) {
        return
      }
      if (
        !useChatStore.getState().importingHistory &&
        ensureAttachmentKey([attachment.file])
      ) {
        retryDraftAttachment(sessionId, id, useSettings.getState().apiKey ?? '', inlineImages)
      }
    },
    [sessionId, inlineImages]
  )`
  )

  s = s.replace(
    `    if (
      unavailable ||
      useChatStore.getState().importingHistory ||
      voice.status !== 'idle' ||
      !prepareDraftMessage(getDraft(sessionId), useUploads.getState().tasks)
    ) {
      return
    }`,
    `    if (unavailable || useChatStore.getState().importingHistory || voice.status !== 'idle') {
      return
    }
    const draft = getDraft(sessionId)
    if (!prepareDraftMessage(draft, useUploads.getState().tasks)) {
      // 附件还在传/传失败时，以前点发送毫无反应，用户会以为发送坏了
      const tasks = useUploads.getState().tasks
      const pending = draft.attachments.some((item) => {
        const status = tasks[item.id]?.status
        return status !== 'done' && status !== 'inline' && status !== 'inline-text'
      })
      if (pending) {
        showToast(t('uploadNotReadyHint'))
      }
      return
    }`
  )

  fs.writeFileSync(p, s, 'utf8')
  console.log('ChatInput ok')
}

// ═══════ 2. AttachmentPicker：「文件」入口用 */* + 多选，避免 accept 超长导致只显示部分格式 ═══════
{
  const p = ROOT + '/src/java/com/temeowde/dschat/AttachmentPicker.java'
  let s = fs.readFileSync(p, 'utf8')
  const start = s.indexOf('    private static ArrayList<Intent> candidates(FileChooserParams params) {')
  const end = s.indexOf('    @Override public boolean onCreate()')
  if (start < 0 || end < 0) throw new Error('candidates block not found')

  const block = `    private static ArrayList<Intent> candidates(FileChooserParams params) {
        ArrayList<Intent> list = new ArrayList<>();
        String[] types = params.getAcceptTypes();
        boolean album = types != null && types.length == 1 && "image/*".equals(types[0]);
        boolean multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
        if (album && Build.VERSION.SDK_INT >= 33) {
            Intent images = new Intent("android.provider.action.PICK_IMAGES").setType("image/*");
            if (multiple)
                images.putExtra("android.provider.extra.PICK_IMAGES_MAX", Math.min(50, MediaStore.getPickImagesMaxLimit()));
            list.add(images);
        }
        if (album) {
            // 相册入口：WebView 给的 image/* 没问题，保持它的选择器语义
            Intent base = params.createIntent();
            Intent strict = new Intent(base).addCategory(Intent.CATEGORY_OPENABLE);
            strict.setAction(base.getAction());
            if (multiple) strict.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            list.add(strict);
            Intent content = new Intent(base).addCategory(Intent.CATEGORY_OPENABLE);
            content.setAction(Intent.ACTION_GET_CONTENT);
            if (multiple) content.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            list.add(content);
            Intent any = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            if (multiple) any.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            list.add(any);
            return list;
        }
        /*
         * 「文件」入口不能直接用 WebView 的 createIntent()：
         * 网页的 accept 是近千个扩展名，WebView 只会把其中能映射的几十个塞进 EXTRA_MIME_TYPES，
         * 并在 type 里只留一个 MIME，结果系统选择器把 md/py/java 等大部分文件都过滤掉了。
         * 网页侧本来就有扩展名白名单校验，这里放开 */* 让用户能选到自己的文件。
         */
        Intent documents = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (multiple) documents.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(documents);
        Intent getContent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (multiple) getContent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(getContent);
        Intent openAny = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*");
        if (multiple) openAny.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(openAny);
        Intent getAny = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
        if (multiple) getAny.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(getAny);
        list.add(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/*"));
        list.add(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/*"));
        return list;
    }

`
  s = s.slice(0, start) + block + s.slice(end)
  fs.writeFileSync(p, s, 'utf8')
  console.log('AttachmentPicker ok')
}

// ═══════ 3. manifest：大文件上传加 largeHeap，降低 renderer 被回收概率 ═══════
{
  const p = ROOT + '/dec2/AndroidManifest.xml'
  let s = fs.readFileSync(p, 'utf8')
  if (!s.includes('android:largeHeap')) {
    s = s.replace('<application ', '<application android:largeHeap="true" ')
    fs.writeFileSync(p, s, 'utf8')
    console.log('manifest largeHeap ok')
  }
}
