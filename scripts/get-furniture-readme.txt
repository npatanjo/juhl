FURNITURE
How to get the app on your Mac, and how to update it


Furniture is an app for designing furniture in 3D. Nate is still building
it, so there is no regular installer yet. Instead, the folder you got from
him has a small file called get-furniture.sh. It gets the newest version of
the app and sets it up for you.

You need a Mac, an internet connection and a few GB of free space.
You do not need to make any accounts.


THE FIRST TIME

1. Open your Downloads folder. You should see a folder called Furniture
   with this file and get-furniture.sh inside. If you only see
   Furniture.zip, double-click it and the folder appears.
   Don't double-click get-furniture.sh. You'll start it in step 3.

2. Open the Terminal app. Press Command and the space bar together, type
   Terminal, and press Return. A window with some text in it opens. You
   type commands here instead of clicking buttons.

3. Copy this line, paste it into the Terminal window, and press Return:

   bash ~/Downloads/Furniture/get-furniture.sh

4. Your Mac may ask you a question or two:
   - "Terminal would like to access files in your Downloads folder":
     click Allow.
   - A window offering to install "command line developer tools": click
     Install and agree to the terms. These are free tools from Apple.
     Leave Terminal open. It carries on by itself when they're done.

5. Wait. The first time can take a while, depending on your internet and
   your Mac. Lots of text will scroll by, and sometimes nothing will seem
   to happen for a few minutes. Both are normal. Keep the Mac awake and
   leave the Terminal window open.

When it's finished, Terminal says "Done" and Furniture opens. You can close
Terminal.


OPENING IT AFTER THAT

Open Furniture from your Applications folder, like any other app. You don't
need Terminal for this.


GETTING THE NEWEST VERSION

When Nate says there's something new, open Terminal and run the same line:

   bash ~/Downloads/Furniture/get-furniture.sh

This is quicker than the first time. If Furniture is open, Terminal will
ask you to save your work and quit it, then finish the update. Designs you
have saved are not touched.

Keep the Furniture folder in Downloads so this keeps working.


A QUICK FIRST LOOK

- Click "Start from a template" on the left and pick something, like the
  bookcase or the lounge chair.
- To look around it, drag with two fingers on a trackpad, or hold the right
  mouse button and drag. Pinch or scroll to zoom.
- Click a part to select it, then drag it to move it.
- Click "Plan" at the top to see what to buy and how to build it.
- Press Command and Z to undo. You can't break anything.


IF SOMETHING GOES WRONG

It says "No such file or directory"
   The folder isn't in Downloads, or its name changed a little. Type the
   word bash and then a space, drag get-furniture.sh from Finder into the
   Terminal window, and press Return.

It says "That did not finish"
   Check your internet and run the line again. It's safe to run as many
   times as you like.

It still doesn't work
   Take a screenshot of the Terminal window and send it to Nate.


REMOVING IT

1. Drag Furniture from your Applications folder to the Trash, and the
   Furniture folder from Downloads.
2. In Finder, open the Go menu, choose "Go to Folder", paste this line and
   press Return:

   ~/.furniture-build

   Go up one level with Command and the up arrow. The folder that is
   selected, .furniture-build, holds the tools used to build the app. Drag
   it to the Trash too.
