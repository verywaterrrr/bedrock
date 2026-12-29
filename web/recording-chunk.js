// A failure in browser storage must not prevent saving the chunk on the server.
export async function preserveChunk({save,upload}){let localError,uploadError;try{await save();}catch(error){localError=error;}try{await upload();}catch(error){uploadError=error;}return {localSaved:!localError,uploaded:!uploadError,localError,uploadError};}
