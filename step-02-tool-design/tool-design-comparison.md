# Tool design comparison: reading a note

| | Deliberately bad example | Live tool |
| --- | --- | --- |
| Name | [`do_thing`](src/examples/bad-get-note.ts) gives no clue that it reads notes. | [`get_note`](src/index.ts) names the action and the item. |
| Description | None. The model has to guess when to call it. | Says to use it to read a saved note when its ID is known. |
| Input | Optional `value` accepts any string, including a title or an empty string. | Required `id` must be a UUID, and its field description explains how to get one. |
| Result | Returns just the body or “No result.” | Returns a readable preview and structured data with the full note. If the note is missing, it suggests `list_notes`. |

For “Read the Stockroom handover note,” the live descriptions give the model a path: call `list_notes` to find the ID by title, then pass that ID to `get_note`. With `do_thing`, neither the name nor the schema tells the model that it should call the tool or what `value` means. The clearer contract makes correct selection and arguments more likely.

The bad example is intentionally excluded from the live tool list.
