export function demoLibrary(index=0,today=new Date().toISOString().slice(0,10)){
  const owner='sample';
  function row(id,text,options={}){
    const post={id,handle:'sample',text,date:today,url:'https://x.com/sample/status/'+id};
    return {...post,posts:[post],creators:['sample'],disposition:'new',topics:[],...options};
  }
  const records=[
    row('101','MCP server implementation. See the next post for the repository.'),
    row('102','Model Context Protocol client implementation https://github.com/example/sample-client'),
    row('103','AI agents can validate tool arguments before execution.',{bookmarkOwners:[owner]}),
    row('104','AI agents evaluation guide for testing multi-step tasks.',{bookmarkOwners:[owner]}),
    row('105','AI retrieval basics.',{bookmarkOwners:[owner],topics:['AI → Retrieval'],disposition:'liked'}),
    row('106','A guide to sourdough starters.')
  ];
  records[0].posts.push(row('107','Server code https://github.com/example/sample-server').posts[0]);
  return {records,owner,paths:['AI → Agents → Evaluation','AI → Agents → Tools','AI → Retrieval'],scope:index===1?'bookmarks':'feed'};
}
