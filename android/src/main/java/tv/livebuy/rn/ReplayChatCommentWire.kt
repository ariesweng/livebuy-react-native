package tv.livebuy.rn

// rn-bridge-forward-backend-error-code-and-replay-raw-core — pure wire map for ONE revealed replay
// comment on the `LBReplayChatRevealed` channel (core `onReplayChatRevealed`).
//
// Same keys and omit rules as the core's own `CHAT_HISTORY_LOADED` comment payload
// (`replayHistoryEventComments` in LivebuyPlayerView.kt + `ChatComposePayload.addRaw`, both
// `internal` to the core, so mirrored here):
//   • always: `text` / `name` / `color` / `reply` / `reply_color` / `time` / `kind` (bridge-only key,
//     already sent before this change) and `composed_text` / `composed_name` / `composed_reply`;
//   • only when non-null: `is_anonymous` (Boolean) / `host_name` / `reply_template` (String; `""` is
//     a real value and is kept);
//   • replay-chat-id-author-rn-core — only when non-null, same omit rule: `ai_name` / `id` / `author`
//     (String; `id` / `author` let the host report / block a replay comment).
// rn-jvm-test-gate-allowlist-fix: takes the comment's already-read fields ([Raw]) instead of the SDK's
// `LBComment`, so the file has zero SDK imports and the pure-JVM gate (jvm-test) can compile it.
// [LivebuyRNModule] reads `LBComment` (incl. `composedText` etc. in the SDK's current language at
// emit time, same as the core payload) and builds the [Raw].
internal object ReplayChatCommentWire {
    data class Raw(
        val text: String,
        val name: String,
        val color: String,
        val reply: String,
        val replyColor: String,
        val time: String,
        val kind: String,
        val isAnonymous: Boolean?,
        val hostName: String?,
        val replyTemplate: String?,
        val aiName: String? = null,
        val id: String? = null,
        val author: String? = null,
    )

    fun row(
        c: Raw,
        composedText: String,
        composedName: String,
        composedReply: String,
    ): Map<String, Any> {
        val item = linkedMapOf<String, Any>(
            "text" to c.text, "name" to c.name, "color" to c.color,
            "reply" to c.reply, "reply_color" to c.replyColor,
            "time" to c.time, "kind" to c.kind,
        )
        c.isAnonymous?.let { item["is_anonymous"] = it }
        c.hostName?.let { item["host_name"] = it }
        c.replyTemplate?.let { item["reply_template"] = it }
        c.aiName?.let { item["ai_name"] = it }
        c.id?.let { item["id"] = it }
        c.author?.let { item["author"] = it }
        item["composed_text"] = composedText
        item["composed_name"] = composedName
        item["composed_reply"] = composedReply
        return item
    }
}
