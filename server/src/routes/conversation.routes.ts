import { Router } from "express";

import {
  appendConversationTurn,
  deleteConversation,
  getAskModel,
  getConversation,
  listConversations,
  setAskModel,
} from "../controllers/conversation.controller";

const router = Router();

router.get("/", listConversations);
router.get("/model", getAskModel);
router.put("/model", setAskModel);
router.post("/turns", appendConversationTurn);
router.delete("/:conversationId", deleteConversation);
router.get("/:conversationId", getConversation);

export default router;
