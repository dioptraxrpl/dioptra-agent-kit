"""pip install langchain-dioptra langgraph langchain-openai ; OPENAI_API_KEY=... python examples/langgraph_agent.py"""
from langgraph.prebuilt import create_react_agent

from langchain_dioptra import get_dioptra_tools

agent = create_react_agent(
    "openai:gpt-4.1-mini",
    tools=get_dioptra_tools(check_defaults={"max_risk_index": 59}),
    prompt="Before recommending any XRPL token trade, call check_xrpl_token_before_trade. Refuse if it returns block. "
           "Always end with: Risk data, not financial advice.",
)
result = agent.invoke({"messages": [("user", "I want to buy $500 of RLUSD issued by rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De. Any red flags?")]})
print(result["messages"][-1].content)
