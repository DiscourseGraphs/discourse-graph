const PublicNoteNotFound = (): React.ReactElement => (
  <>
    <h1 className="font-serif text-4xl font-semibold tracking-tight">
      This note is unavailable
    </h1>
    <p className="mt-4 text-stone-600">
      Check the link or ask the person who shared it for a new one.
    </p>
  </>
);

export default PublicNoteNotFound;
